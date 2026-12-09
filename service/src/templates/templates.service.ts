import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Repository, type Actor, type RecordEntity } from "@sc/nest-common";
import {
  CONTRACT_TEMPLATES,
  CONTRACT_TYPE_ROWS,
  MILESTONE_TEMPLATES,
  PLATFORM_ORG,
  contractTemplateSeeds,
} from "./seed";
import { configuredRuleSet, upgradeTemplateRuleSet } from "./rule-sets";
import { assertOwns, CatalogService, ownerOf, workflowView } from "./catalog";
import type { CreateTemplateDto, UpdateTemplateDto } from "./dto";
import { adminEntry, assertDeletable, DRAFTS, historyOf } from "./history";
import { CODES, unprocessable } from "../contracts/errors";
import { penaltyCapProblems } from "../contracts/legal";
import { upgradeTemplateMoney } from "../contracts/money";

/** Rows the caller may use: the shared seed rows and the caller's own company copies (N2). */
const visibleTo = (actor: Actor) => (row: RecordEntity) =>
  row.organizationId === PLATFORM_ORG ||
  row.organizationId === actor.organizationId;

/** A shared template the caller's company hid from its drafters (`hiddenFor`). */
const hiddenFor = (row: RecordEntity, organizationId: string) =>
  ((row.hiddenFor ?? []) as string[]).includes(organizationId);

/** Percents are stored with a dot and two decimals ("8" → "8.00"), as drafts store them. */
const percent = (value: string) => {
  const [whole, fraction = ""] = value.replace(",", ".").split(".");
  return `${BigInt(whole)}.${fraction.padEnd(2, "0")}`;
};

/**
 * A template as GET /templates and the administration show it: whose it is (`organizationId`,
 * `OPS` for a shared one) and, for the caller's company, whether it hid a shared one.
 */
const templateView = (row: RecordEntity, organizationId?: string) => ({
  id: row.id,
  organizationId: row.organizationId ?? PLATFORM_ORG,
  hidden: organizationId ? hiddenFor(row, organizationId) : false,
  code: row.code ?? row.id,
  version: row.version,
  name: row.name,
  description: row.description ?? "",
  signerRoles: row.signerRoles,
  contractType: row.contractType,
  approvalPolicy: row.approvalPolicy,
  ruleSetId: row.ruleSetId,
  ruleSetVersion: row.ruleSetVersion,
  workflowId: row.workflowId ?? null,
  valueVnd: row.valueVnd,
  graceDays: row.graceDays,
  penaltyRatePct: row.penaltyRatePct,
  maxPenaltyPct: row.maxPenaltyPct,
  documentBody: row.documentBody ?? "",
  active: row.active,
  origin: row.origin ?? "SEED",
  updatedAt: row.updatedAt,
});

const byId = (a: RecordEntity, b: RecordEntity) =>
  String(a.id).localeCompare(String(b.id));

@Injectable()
export class TemplatesService {
  constructor(
    private readonly repo: Repository,
    readonly catalog: CatalogService,
  ) {}

  /**
   * Writes the seed templates once. A collection that already has rows is left alone, so a
   * template an administrator deleted or edited is never brought back or overwritten.
   */
  async seed() {
    const now = new Date().toISOString();
    const stamp = { version: 1, createdAt: now, updatedAt: now };
    const templates = await this.repo.list(CONTRACT_TEMPLATES);
    // Seeded once; templates written before money was whole VND move to it.
    const customMissing =
      templates.length > 0 && !templates.some((row) => row.id === "CUSTOM");
    if (
      !templates.length ||
      customMissing ||
      templates.some(
        (row) =>
          upgradeTemplateMoney(structuredClone(row)) ||
          upgradeTemplateRuleSet(structuredClone(row)),
      )
    )
      await this.repo.mutate(CONTRACT_TEMPLATES, (items) => {
        if (!items.length)
          for (const template of contractTemplateSeeds())
            items.push({ ...template, ...stamp });
        // A database seeded before the free-order template existed gets it once.
        if (!items.some((row) => row.id === "CUSTOM"))
          for (const template of contractTemplateSeeds())
            if (template.id === "CUSTOM") items.push({ ...template, ...stamp });
        items.forEach(upgradeTemplateMoney);
        items.forEach(upgradeTemplateRuleSet);
      });
    await this.repo.mutate(MILESTONE_TEMPLATES, (items) => {
      items.forEach(upgradeTemplateRuleSet);
    });
    await this.catalog.seed(stamp);
  }

  /** An active contract template the caller may draft from, or undefined. */
  async activeTemplate(actor: Actor, id: string) {
    return (await this.repo.list(CONTRACT_TEMPLATES)).find(
      (row) =>
        row.id === id &&
        row.active === true &&
        visibleTo(actor)(row) &&
        !hiddenFor(row, actor.organizationId),
    );
  }

  /** Signing-order templates may cover several types; the type's workflow supplies its release. */
  async resolveRuleSet(
    organizationId: string,
    templateId: string,
    contractType: string,
    requestedId?: string,
  ) {
    const [templates, types] = await Promise.all([
      this.repo.list(CONTRACT_TEMPLATES),
      this.repo.list(CONTRACT_TYPE_ROWS),
    ]);
    const visible = (row: RecordEntity) =>
      row.organizationId === PLATFORM_ORG ||
      row.organizationId === organizationId;
    const selected = templates.find(
      (row) =>
        row.id === templateId &&
        visible(row) &&
        row.contractType === contractType,
    );
    // The type names its rule set (`contract-types`), as the Data Pack workflow did before.
    const workflow = types.find((row) => row.id === contractType);
    if (selected && !configuredRuleSet(selected)) return undefined;
    if (!selected && workflow && !configuredRuleSet(workflow)) return undefined;
    const candidates = [
      selected,
      workflow,
      ...templates.filter(
        (row) =>
          visible(row) &&
          row.active === true &&
          row.contractType === contractType,
      ),
    ]
      .map(configuredRuleSet)
      .filter((value) => value !== undefined);
    return requestedId === undefined
      ? candidates[0]
      : candidates.find((value) => value.id === requestedId);
  }

  /**
   * Active contract templates and the milestone workflows the caller may draft with; an
   * administrator (`contract-templates:update`) may ask for the retired ones too.
   */
  async list(actor: Actor, includeInactive = false) {
    const [templates, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TEMPLATES),
      this.repo.list(MILESTONE_TEMPLATES),
    ]);
    return {
      contractTemplates: templates
        .filter(
          (row) =>
            visibleTo(actor)(row) &&
            // Drafting sees the active templates its company did not hide; the administration all.
            (includeInactive ||
              (row.active === true && !hiddenFor(row, actor.organizationId))),
        )
        .sort(byId)
        .map((row) => templateView(row, actor.organizationId)),
      workflows: workflows
        .filter(
          (row) =>
            (includeInactive || row.active !== false) && visibleTo(actor)(row),
        )
        .sort(byId)
        .map(workflowView),
    };
  }

  /**
   * The rule set a template of this type follows: the one asked for if a workflow or template of
   * the type is configured with it, else the type's standard one. Its version is pinned here.
   */
  private async ruleSetOf(
    contractType: string,
    requestedId?: string,
    organizationId?: string,
  ) {
    const [templates, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TEMPLATES),
      this.repo.list(MILESTONE_TEMPLATES),
    ]);
    const type = await this.catalog.requireActiveType(
      contractType,
      "contractType",
      organizationId,
    );
    const candidates = [
      configuredRuleSet(type),
      ...[...workflows, ...templates]
        .filter((row) => row.contractType === contractType)
        .map(configuredRuleSet),
    ].filter((value) => !!value);
    const found =
      requestedId === undefined
        ? candidates[0]
        : candidates.find((value) => value.id === requestedId);
    if (!found) throw unprocessable({ ruleSetId: "INVALID_OPTION" });
    return found;
  }

  /** BR-A05 holds for a template too: its default cap may not pass the legal cap of its type. */
  private checkCap(contractType: string, maxPenaltyPct: string) {
    const problems = penaltyCapProblems(contractType, maxPenaltyPct);
    if (Object.keys(problems).length) throw unprocessable(problems);
  }

  /**
   * POST /templates (`contract-templates:create`): a shared template every company drafts from.
   * Drafts copy the template when created (`templateSnapshot`), so later edits never change them.
   */
  async create(actor: Actor, input: CreateTemplateDto) {
    this.checkCap(input.contractType, input.maxPenaltyPct);
    const ruleSet = await this.ruleSetOf(
      input.contractType,
      input.ruleSetId,
      actor.organizationId,
    );
    if (input.workflowId)
      await this.catalog.requireTemplateWorkflow(
        input.contractType,
        input.workflowId,
        actor.organizationId,
      );
    const now = new Date().toISOString();
    const row: RecordEntity = {
      id: input.code,
      code: input.code,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
      // The platform's staff add a shared template, a company's administrator one of its own.
      organizationId: actor.organizationId,
      origin: "APP",
      name: input.name,
      description: input.description ?? "",
      contractType: input.contractType,
      approvalPolicy: input.approvalPolicy,
      ruleSetId: ruleSet.id,
      ruleSetVersion: ruleSet.version,
      workflowId: input.workflowId ?? null,
      valueVnd: input.valueVnd,
      graceDays: input.graceDays,
      penaltyRatePct: percent(input.penaltyRatePct),
      maxPenaltyPct: percent(input.maxPenaltyPct),
      signerRoles: input.signerRoles,
      documentBody: input.documentBody ?? "",
      active: input.active ?? true,
    };
    await this.repo.mutate(
      CONTRACT_TEMPLATES,
      (items) => {
        if (items.some((item) => item.id === row.id))
          throw new ConflictException(CODES.TEMPLATE_CODE_TAKEN);
        items.push(row);
      },
      adminEntry("CREATE", CONTRACT_TEMPLATES, String(row.id), actor),
    );
    return templateView(row, actor.organizationId);
  }

  /**
   * PATCH /templates/{id} (`contract-templates:update`): the terms sent, at the version read
   * (409 VERSION_CONFLICT otherwise). A new type moves the template to that type's rule set.
   */
  /**
   * GET /templates/{id}/history (`contract-templates:update`): who changed the template and when,
   * with the fields each write changed; 404 NOT_FOUND for a template that does not exist.
   */
  async history(actor: Actor, id: string) {
    if (
      !(await this.repo.list(CONTRACT_TEMPLATES)).some(
        (row) => row.id === id && visibleTo(actor)(row),
      )
    )
      throw new NotFoundException(CODES.NOT_FOUND);
    return historyOf(this.repo, CONTRACT_TEMPLATES, id);
  }

  /**
   * DELETE /templates/{id} (`contract-templates:delete`): a template made here that no draft was
   * started from (409 SEED_NOT_DELETABLE, STILL_IN_USE otherwise: retire it instead).
   */
  /**
   * PUT /templates/{id}/hidden: a company hides a shared template from its drafters, or shows it
   * again. The template stays for every other company and for the drafts that already use it; it
   * does not change, so its version stays. A company's own template is retired instead (409
   * TEMPLATE_NOT_SHARED), as is a shared one by the platform.
   */
  async setHidden(actor: Actor, id: string, hidden: boolean) {
    let saved: RecordEntity | undefined;
    await this.repo.mutate(
      CONTRACT_TEMPLATES,
      (items) => {
        const row = items.find(
          (item) => item.id === id && visibleTo(actor)(item),
        );
        if (!row) throw new NotFoundException(CODES.NOT_FOUND);
        if (ownerOf(row) === actor.organizationId)
          throw new ConflictException(CODES.TEMPLATE_NOT_SHARED);
        const others = ((row.hiddenFor ?? []) as string[]).filter(
          (org) => org !== actor.organizationId,
        );
        row.hiddenFor = hidden ? [...others, actor.organizationId] : others;
        saved = row;
      },
      adminEntry("UPDATE", CONTRACT_TEMPLATES, id, actor),
    );
    return templateView(saved!, actor.organizationId);
  }

  async remove(actor: Actor, id: string) {
    const [rows, drafts] = await Promise.all([
      this.repo.list(CONTRACT_TEMPLATES),
      this.repo.list(DRAFTS),
    ]);
    const row = assertOwns(
      actor,
      rows.find((item) => item.id === id),
    );
    assertDeletable(
      row,
      drafts.some((d) => d.templateId === id),
    );
    await this.repo.mutate(
      CONTRACT_TEMPLATES,
      (items) => {
        const at = items.findIndex((item) => item.id === id);
        if (at < 0) throw new NotFoundException(CODES.NOT_FOUND);
        items.splice(at, 1);
      },
      adminEntry("DELETE", CONTRACT_TEMPLATES, id, actor),
    );
  }

  async update(actor: Actor, id: string, input: UpdateTemplateDto) {
    const { version, ...sent } = input;
    const changes = Object.fromEntries(
      Object.entries(sent).filter(([, value]) => value !== undefined),
    ) as Omit<UpdateTemplateDto, "version">;
    let saved: RecordEntity | undefined;
    const current = assertOwns(
      actor,
      (await this.repo.list(CONTRACT_TEMPLATES)).find((row) => row.id === id),
    );
    const contractType = String(changes.contractType ?? current.contractType);
    this.checkCap(
      contractType,
      changes.maxPenaltyPct ?? String(current.maxPenaltyPct),
    );
    const ruleSet =
      changes.ruleSetId !== undefined || changes.contractType !== undefined
        ? await this.ruleSetOf(
            contractType,
            changes.ruleSetId ??
              (changes.contractType ? undefined : String(current.ruleSetId)),
            actor.organizationId,
          )
        : undefined;
    // The milestone template belongs to the type: one sent is checked against it; a new type
    // drops the old one unless a new one is sent.
    if (changes.workflowId)
      await this.catalog.requireTemplateWorkflow(
        contractType,
        changes.workflowId,
        actor.organizationId,
      );
    const workflowId =
      changes.workflowId !== undefined
        ? changes.workflowId
        : changes.contractType !== undefined &&
            changes.contractType !== current.contractType
          ? null
          : undefined;
    await this.repo.mutate(
      CONTRACT_TEMPLATES,
      (items) => {
        const row = items.find((item) => item.id === id);
        if (!row) throw new NotFoundException(CODES.NOT_FOUND);
        if (row.version !== version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, changes, {
          ...(changes.penaltyRatePct && {
            penaltyRatePct: percent(changes.penaltyRatePct),
          }),
          ...(changes.maxPenaltyPct && {
            maxPenaltyPct: percent(changes.maxPenaltyPct),
          }),
          ...(ruleSet && {
            ruleSetId: ruleSet.id,
            ruleSetVersion: ruleSet.version,
          }),
          ...(workflowId !== undefined && { workflowId }),
          version: Number(row.version) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.id,
        });
        saved = { ...row };
      },
      adminEntry("UPDATE", CONTRACT_TEMPLATES, id, actor),
    );
    return templateView(saved!, actor.organizationId);
  }
}
