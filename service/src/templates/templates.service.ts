import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Repository, type Actor, type RecordEntity } from "@sc/nest-common";
import {
  CONTRACT_TEMPLATES,
  MILESTONE_TEMPLATES,
  PLATFORM_ORG,
  contractTemplateSeeds,
  workflowSeeds,
} from "./seed";
import {
  TYPE_RULE_SETS,
  configuredRuleSet,
  upgradeTemplateRuleSet,
} from "./rule-sets";
import type { CreateTemplateDto, UpdateTemplateDto } from "./dto";
import { CODES, unprocessable } from "../contracts/errors";
import { penaltyCapProblems } from "../contracts/legal";
import { upgradeTemplateMoney } from "../contracts/money";

/** Rows the caller may use: the shared seed rows and the caller's own company copies (N2). */
const visibleTo = (actor: Actor) => (row: RecordEntity) =>
  row.organizationId === PLATFORM_ORG ||
  row.organizationId === actor.organizationId;

/** Percents are stored with a dot and two decimals ("8" → "8.00"), as drafts store them. */
const percent = (value: string) => {
  const [whole, fraction = ""] = value.replace(",", ".").split(".");
  return `${BigInt(whole)}.${fraction.padEnd(2, "0")}`;
};

/** A template as GET /templates and the administration show it. */
const templateView = (row: RecordEntity) => ({
  id: row.id,
  code: row.code ?? row.id,
  version: row.version,
  name: row.name,
  description: row.description ?? "",
  signerRoles: row.signerRoles,
  contractType: row.contractType,
  approvalPolicy: row.approvalPolicy,
  ruleSetId: row.ruleSetId,
  ruleSetVersion: row.ruleSetVersion,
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
  constructor(private readonly repo: Repository) {}

  /**
   * Writes the seed templates once. A collection that already has rows is left alone, so a
   * template an administrator deleted or edited is never brought back or overwritten.
   */
  async seed() {
    const now = new Date().toISOString();
    const stamp = { version: 1, createdAt: now, updatedAt: now };
    const templates = await this.repo.list(CONTRACT_TEMPLATES);
    // Seeded once; templates written before money was whole VND move to it.
    if (
      !templates.length ||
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
        items.forEach(upgradeTemplateMoney);
        items.forEach(upgradeTemplateRuleSet);
      });
    await this.repo.mutate(MILESTONE_TEMPLATES, (items) => {
      if (items.length) {
        items.forEach(upgradeTemplateRuleSet);
        return;
      }
      for (const workflow of workflowSeeds())
        items.push({
          ...workflow,
          organizationId: PLATFORM_ORG,
          copiedFrom: null,
          origin: "SEED",
          ...stamp,
        });
    });
  }

  /** An active contract template the caller may draft from, or undefined. */
  async activeTemplate(actor: Actor, id: string) {
    return (await this.repo.list(CONTRACT_TEMPLATES)).find(
      (row) => row.id === id && row.active === true && visibleTo(actor)(row),
    );
  }

  /** The shared (OPS) milestone workflow of a contract type, or undefined. */
  async standardWorkflow(contractType: string) {
    return (await this.repo.list(MILESTONE_TEMPLATES)).find(
      (row) =>
        row.contractType === contractType &&
        row.organizationId === PLATFORM_ORG,
    );
  }

  /** Signing-order templates may cover several types; the type's workflow supplies its release. */
  async resolveRuleSet(
    organizationId: string,
    templateId: string,
    contractType: string,
    requestedId?: string,
  ) {
    const [templates, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TEMPLATES),
      this.repo.list(MILESTONE_TEMPLATES),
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
    const workflow = workflows.find(
      (row) =>
        row.contractType === contractType &&
        row.organizationId === PLATFORM_ORG,
    );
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
            (includeInactive || row.active === true) && visibleTo(actor)(row),
        )
        .sort(byId)
        .map(templateView),
      workflows: workflows
        .filter(visibleTo(actor))
        .sort(byId)
        .map((row) => ({
          id: row.id,
          contractType: row.contractType,
          ruleSetId: row.ruleSetId,
          ruleSetVersion: row.ruleSetVersion,
          organizationId: row.organizationId,
          copiedFrom: row.copiedFrom ?? null,
          stages: row.stages,
        })),
    };
  }

  /**
   * The rule set a template of this type follows: the one asked for if a workflow or template of
   * the type is configured with it, else the type's standard one. Its version is pinned here.
   */
  private async ruleSetOf(contractType: string, requestedId?: string) {
    const [templates, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TEMPLATES),
      this.repo.list(MILESTONE_TEMPLATES),
    ]);
    const standard = TYPE_RULE_SETS[contractType];
    const candidates = [
      standard && { id: standard.ruleSetId, version: standard.ruleSetVersion },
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
    const ruleSet = await this.ruleSetOf(input.contractType, input.ruleSetId);
    const now = new Date().toISOString();
    const row: RecordEntity = {
      id: input.code,
      code: input.code,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
      organizationId: PLATFORM_ORG,
      origin: "APP",
      name: input.name,
      description: input.description ?? "",
      contractType: input.contractType,
      approvalPolicy: input.approvalPolicy,
      ruleSetId: ruleSet.id,
      ruleSetVersion: ruleSet.version,
      valueVnd: input.valueVnd,
      graceDays: input.graceDays,
      penaltyRatePct: percent(input.penaltyRatePct),
      maxPenaltyPct: percent(input.maxPenaltyPct),
      signerRoles: input.signerRoles,
      documentBody: input.documentBody ?? "",
      active: input.active ?? true,
    };
    await this.repo.mutate(CONTRACT_TEMPLATES, (items) => {
      if (items.some((item) => item.id === row.id))
        throw new ConflictException(CODES.TEMPLATE_CODE_TAKEN);
      items.push(row);
    });
    return templateView(row);
  }

  /**
   * PATCH /templates/{id} (`contract-templates:update`): the terms sent, at the version read
   * (409 VERSION_CONFLICT otherwise). A new type moves the template to that type's rule set.
   */
  async update(actor: Actor, id: string, input: UpdateTemplateDto) {
    const { version, ...sent } = input;
    const changes = Object.fromEntries(
      Object.entries(sent).filter(([, value]) => value !== undefined),
    ) as Partial<CreateTemplateDto>;
    let saved: RecordEntity | undefined;
    const current = (await this.repo.list(CONTRACT_TEMPLATES)).find(
      (row) => row.id === id && row.organizationId === PLATFORM_ORG,
    );
    if (!current) throw new NotFoundException(CODES.NOT_FOUND);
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
          )
        : undefined;
    await this.repo.mutate(CONTRACT_TEMPLATES, (items) => {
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
        version: Number(row.version) + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: actor.id,
      });
      saved = { ...row };
    });
    return templateView(saved!);
  }
}
