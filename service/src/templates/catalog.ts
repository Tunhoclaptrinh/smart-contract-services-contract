import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Repository, type Actor, type RecordEntity } from "@sc/nest-common";
import {
  APPROVAL_TIER_ROWS,
  APPROVAL_TIERS_ID,
  CONTRACT_TEMPLATES,
  CONTRACT_TYPE_ROWS,
  EVIDENCE_TYPE_ROWS,
  MILESTONE_TEMPLATES,
  MILESTONE_TYPE_ROWS,
  PLATFORM_ORG,
  contractTypeSeeds,
  TYPE_DESCRIPTIONS,
  workflowSeeds,
} from "./seed";
import { configuredRuleSet } from "./rule-sets";
import type {
  CreateContractTypeDto,
  CreateEvidenceTypeDto,
  CreateMilestoneTypeDto,
  CreateWorkflowDto,
  SetApprovalTiersDto,
  StageDto,
  UpdateContractTypeDto,
  UpdateEvidenceTypeDto,
  UpdateMilestoneTypeDto,
  UpdateWorkflowDto,
} from "./catalog.dto";
import {
  evidenceTypeNames,
  milestoneTypeNames,
} from "../contracts/sample-document";
import { EVENT_SIDE, type Party } from "../contracts/members";
import { CODES, unprocessable } from "../contracts/errors";
import { toCents } from "../contracts/schedule";
import { CUSTOM_MILESTONE } from "../contracts/milestones";
import { MILESTONE_DESCRIPTIONS } from "./milestone-descriptions";
import { adminEntry, assertDeletable, DRAFTS, historyOf } from "./history";
import { DEFAULT_APPROVAL_TIERS, type ApprovalTier } from "../contracts/legal";

/** A contract type as GET /templates/contract-types and the administration show it. */
const typeView = (row: RecordEntity, workflows: RecordEntity[]) => ({
  code: row.code ?? row.id,
  version: row.version,
  name: row.name,
  description: row.description ?? "",
  ruleSetId: row.ruleSetId,
  ruleSetVersion: row.ruleSetVersion,
  legalProfile: row.legalProfile ?? "COMMERCIAL",
  defaultWorkflowId: defaultOf(row, workflows)?.id ?? null,
  workflowCount: workflows.filter((w) => w.contractType === row.id).length,
  active: row.active !== false,
  origin: row.origin ?? "SEED",
  updatedAt: row.updatedAt,
});

/** A milestone template (workflow) with its stages, as drafting and the administration read it. */
export const workflowView = (row: RecordEntity) => ({
  id: row.id,
  version: row.version,
  name: row.name ?? row.id,
  description: row.description ?? "",
  contractType: row.contractType,
  ruleSetId: row.ruleSetId,
  ruleSetVersion: row.ruleSetVersion,
  organizationId: row.organizationId,
  copiedFrom: row.copiedFrom ?? null,
  active: row.active !== false,
  origin: row.origin ?? "SEED",
  stages: row.stages,
  updatedAt: row.updatedAt,
});

const shared = (row: RecordEntity) => row.organizationId === PLATFORM_ORG;
const active = (row: RecordEntity) => row.active !== false;
const byCode = (a: RecordEntity, b: RecordEntity) =>
  String(a.id).localeCompare(String(b.id));

/** The workflow a new draft of the type starts from: the chosen default, else the first active. */
function defaultOf(type: RecordEntity, workflows: RecordEntity[]) {
  const own = workflows
    .filter((w) => w.contractType === type.id && shared(w) && active(w))
    .sort(byCode);
  return own.find((w) => w.id === type.defaultWorkflowId) ?? own[0];
}

export interface StageRow {
  type: string;
  name: string;
  eventTypes: string[];
  latePenalty: boolean;
  offsetDays: number;
}

/**
 * The milestone types the Data Pack workflows of a rule set use, each with the name, documents,
 * late penalty and due day of its stage there (the fullest workflow first), in contract order:
 * the seed of the milestone type catalogue.
 */
function milestoneDefaultsOf(ruleSetId: string, workflows: RecordEntity[]) {
  const found = new Map<string, StageRow>();
  const ordered = workflows
    .filter((w) => w.ruleSetId === ruleSetId)
    .sort(
      (a, b) =>
        Number(a.origin === "APP") - Number(b.origin === "APP") ||
        // The fullest workflow first: its due days place every stage in one schedule.
        (b.stages as unknown[]).length - (a.stages as unknown[]).length ||
        byCode(a, b),
    );
  for (const workflow of ordered)
    for (const stage of workflow.stages as StageRow[])
      if (!found.has(stage.type))
        found.set(stage.type, {
          type: stage.type,
          name: stage.name,
          eventTypes: stage.eventTypes,
          latePenalty: stage.latePenalty,
          offsetDays: stage.offsetDays,
        });
  return [...found.values()].sort(
    (a, b) => a.offsetDays - b.offsetDays || a.type.localeCompare(b.type),
  );
}

/** A milestone type as GET /templates/milestone-types and the administration show it. */
const milestoneTypeView = (row: RecordEntity) => ({
  id: row.id,
  version: row.version,
  type: row.type,
  ruleSetId: row.ruleSetId,
  // A row an edit with null emptied (before SentNotNull) still lists, by its code.
  name: row.name ?? row.type,
  description: row.description ?? "",
  eventTypes: Array.isArray(row.eventTypes) ? row.eventTypes : [],
  latePenalty: row.latePenalty,
  offsetDays: row.offsetDays,
  active: active(row),
  origin: row.origin ?? "SEED",
  updatedAt: row.updatedAt,
});
/** A document type as GET /templates/evidence-types and the administration show it. */
const evidenceTypeView = (row: RecordEntity) => ({
  type: row.id,
  version: row.version,
  name: row.name,
  description: row.description ?? "",
  side: row.side,
  active: active(row),
  origin: row.origin ?? "SEED",
  updatedAt: row.updatedAt,
});
const byOrder = (a: RecordEntity, b: RecordEntity) =>
  Number(a.offsetDays) - Number(b.offsetDays) ||
  String(a.type).localeCompare(String(b.type));

/**
 * Contract types and milestone templates as data an administrator manages, instead of the four
 * fixed in code: a new type names its rule set, and each type may offer several workflows the
 * drafter chooses from (`workflowId` on POST /contracts).
 */
/** The collection of each catalogue kind whose history may be read. */
const CATALOG_ROWS = {
  "contract-types": CONTRACT_TYPE_ROWS,
  "milestone-types": MILESTONE_TYPE_ROWS,
  "evidence-types": EVIDENCE_TYPE_ROWS,
  workflows: MILESTONE_TEMPLATES,
  "approval-tiers": APPROVAL_TIER_ROWS,
} as const;

/** The tiers from the lowest value up. */
const byValue = (a: ApprovalTier, b: ApprovalTier) =>
  BigInt(a.aboveVnd) < BigInt(b.aboveVnd) ? -1 : 1;

@Injectable()
export class CatalogService {
  constructor(private readonly repo: Repository) {}

  /**
   * The four Data Pack types, once (and their description, when written without one); the seed
   * workflows missing by id (the second choice per type
   * came later), and names on the workflows written before they had one.
   */
  async seed(stamp: { version: number; createdAt: string; updatedAt: string }) {
    await this.repo.mutate(CONTRACT_TYPE_ROWS, (items) => {
      if (!items.length)
        for (const type of contractTypeSeeds())
          items.push({ ...type, ...stamp });
      // Seed types written before they had a description get it; one an administrator gave stays.
      for (const item of items)
        if (
          item.origin === "SEED" &&
          !item.description &&
          TYPE_DESCRIPTIONS[String(item.id)]
        )
          item.description = TYPE_DESCRIPTIONS[String(item.id)];
    });
    await this.repo.mutate(MILESTONE_TEMPLATES, (items) => {
      for (const seed of workflowSeeds()) {
        const row = items.find((item) => item.id === seed.id);
        if (!row)
          items.push({
            ...seed,
            organizationId: PLATFORM_ORG,
            copiedFrom: null,
            active: true,
            origin: "SEED",
            ...stamp,
          });
        else if (row.name === undefined)
          Object.assign(row, {
            name: seed.name,
            description: seed.description,
            active: row.active ?? true,
          });
      }
    });
    // The approval tiers by value, once: what drafting checked before they were data.
    await this.repo.mutate(APPROVAL_TIER_ROWS, (items) => {
      if (!items.some((item) => item.id === APPROVAL_TIERS_ID))
        items.push({
          id: APPROVAL_TIERS_ID,
          ...stamp,
          tiers: structuredClone(DEFAULT_APPROVAL_TIERS),
          origin: "SEED",
        });
    });
    // The documents execution and decision know, with their party (BR-A06), missing ones by code.
    const evidenceNames = evidenceTypeNames("vi");
    await this.repo.mutate(EVIDENCE_TYPE_ROWS, (items) => {
      for (const [type, side] of Object.entries(EVENT_SIDE)) {
        if (items.some((item) => item.id === type)) continue;
        items.push({
          id: type,
          ...stamp,
          name: evidenceNames[type] ?? type,
          description: "",
          side,
          active: true,
          origin: "SEED",
        });
      }
    });
    // Every rule set offers a "Mốc khác" the drafter names (approved by a person, never by rules).
    for (const type of await this.repo.list(CONTRACT_TYPE_ROWS))
      await this.ensureCustomType(String(type.ruleSetId), stamp);
    // The milestone types each rule set's Data Pack workflows use, missing ones by id.
    const workflows = await this.repo.list(MILESTONE_TEMPLATES);
    const names = milestoneTypeNames("vi");
    const ruleSetIds = [
      ...new Set(
        workflows.filter((w) => w.origin !== "APP").map((w) => w.ruleSetId),
      ),
    ];
    await this.repo.mutate(MILESTONE_TYPE_ROWS, (items) => {
      for (const ruleSetId of ruleSetIds)
        for (const stage of milestoneDefaultsOf(String(ruleSetId), workflows)) {
          const id = `${ruleSetId}:${stage.type}`;
          const found = items.find((item) => item.id === id);
          // A seeded type nobody has edited yet gets the description it was seeded without.
          if (found) {
            if (
              found.origin === "SEED" &&
              found.version === 1 &&
              !found.description
            )
              found.description = MILESTONE_DESCRIPTIONS[stage.type] ?? "";
            continue;
          }
          items.push({
            id,
            ...stamp,
            type: stage.type,
            ruleSetId,
            name: names[stage.type] ?? stage.name,
            description: MILESTONE_DESCRIPTIONS[stage.type] ?? "",
            eventTypes: stage.eventTypes,
            latePenalty: stage.latePenalty,
            offsetDays: stage.offsetDays,
            active: true,
            origin: "SEED",
          });
        }
    });
  }

  /**
   * The "Mốc khác" of a rule set (`CUSTOM_MILESTONE`), added once: the drafter names it, its
   * approval is never waived, and it orders last.
   */
  private async ensureCustomType(
    ruleSetId: string,
    stamp?: { version: number; createdAt: string; updatedAt: string },
  ) {
    const now = new Date().toISOString();
    await this.repo.mutate(MILESTONE_TYPE_ROWS, (items) => {
      const id = `${ruleSetId}:${CUSTOM_MILESTONE}`;
      if (items.some((item) => item.id === id)) return;
      items.push({
        id,
        ...(stamp ?? { version: 1, createdAt: now, updatedAt: now }),
        type: CUSTOM_MILESTONE,
        ruleSetId,
        name: "Mốc khác",
        description:
          "Mốc người soạn tự đặt tên; luôn do người bên mua duyệt trước khi chi.",
        eventTypes: ["ACCEPTANCE"],
        latePenalty: false,
        offsetDays: 3650,
        active: true,
        origin: "SEED",
      });
    });
  }

  /** The milestone types of a rule set (every rule set when none), active ones unless asked. */
  async milestoneTypes(ruleSetId?: string, includeInactive = false) {
    return (await this.repo.list(MILESTONE_TYPE_ROWS))
      .filter(
        (row) =>
          (!ruleSetId || row.ruleSetId === ruleSetId) &&
          (includeInactive || active(row)),
      )
      .sort(byOrder);
  }

  /** GET /templates/milestone-types. */
  async listMilestoneTypes(ruleSetId?: string, includeInactive = false) {
    return {
      milestoneTypes: (
        await this.milestoneTypes(ruleSetId, includeInactive)
      ).map(milestoneTypeView),
    };
  }

  /**
   * POST /templates/milestone-types (`milestone-templates:create`): a milestone type of a rule set
   * the catalogue knows. Decision must hold rules for it, or its milestones cannot be released.
   */
  async createMilestoneType(actor: Actor, input: CreateMilestoneTypeDto) {
    const { ruleSets } = await this.ruleSetOptions();
    if (!ruleSets.some((r) => r.ruleSetId === input.ruleSetId))
      throw unprocessable({ ruleSetId: "INVALID_OPTION" });
    const problems = await this.eventProblems(input.eventTypes);
    if (Object.keys(problems).length) throw unprocessable(problems);
    const now = new Date().toISOString();
    const row: RecordEntity = {
      id: `${input.ruleSetId}:${input.type}`,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
      type: input.type,
      ruleSetId: input.ruleSetId,
      name: input.name,
      description: input.description ?? "",
      eventTypes: input.eventTypes,
      latePenalty: input.latePenalty,
      offsetDays: input.offsetDays,
      active: input.active ?? true,
      origin: "APP",
    };
    await this.repo.mutate(
      MILESTONE_TYPE_ROWS,
      (items) => {
        if (items.some((item) => item.id === row.id))
          throw new ConflictException(CODES.TEMPLATE_CODE_TAKEN);
        items.push(row);
      },
      adminEntry("CREATE", MILESTONE_TYPE_ROWS, String(row.id), actor),
    );
    return milestoneTypeView(row);
  }

  /**
   * PATCH /templates/milestone-types/{id} (`milestone-templates:update`), at the version read.
   * A type an active workflow still uses may not be retired; workflows keep their own stages.
   */
  async updateMilestoneType(
    actor: Actor,
    id: string,
    input: UpdateMilestoneTypeDto,
  ) {
    if (input.eventTypes) {
      const problems = await this.eventProblems(input.eventTypes);
      if (Object.keys(problems).length) throw unprocessable(problems);
    }
    if (input.active === false) {
      const [ruleSetId, type] = id.split(":");
      const used = (await this.repo.list(MILESTONE_TEMPLATES)).some(
        (w) =>
          w.ruleSetId === ruleSetId &&
          active(w) &&
          (w.stages as { type: string }[]).some((s) => s.type === type),
      );
      if (used) throw unprocessable({ active: "MILESTONE_TYPE_IN_USE" });
    }
    let saved: RecordEntity | undefined;
    await this.repo.mutate(
      MILESTONE_TYPE_ROWS,
      (items) => {
        const row = items.find((item) => item.id === id);
        if (!row) throw new NotFoundException(CODES.NOT_FOUND);
        if (row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        const { version: _version, ...changes } = input;
        Object.assign(row, changes, {
          version: Number(row.version) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.id,
        });
        saved = { ...row };
      },
      adminEntry("UPDATE", MILESTONE_TYPE_ROWS, id, actor),
    );
    return milestoneTypeView(saved!);
  }

  /** The document types, in code order; active ones unless asked. */
  async evidenceTypes(includeInactive = false) {
    return (await this.repo.list(EVIDENCE_TYPE_ROWS))
      .filter((row) => includeInactive || active(row))
      .sort(byCode);
  }

  /** GET /templates/evidence-types. */
  async listEvidenceTypes(includeInactive = false) {
    return {
      evidenceTypes: (await this.evidenceTypes(includeInactive)).map(
        evidenceTypeView,
      ),
    };
  }

  /**
   * The party that submits each document type, retired ones included (signed contracts keep
   * theirs); the built-in party for a code the catalogue has lost.
   */
  async sideOf(): Promise<(type: string) => Party | undefined> {
    const sides = new Map(
      (await this.evidenceTypes(true)).map((row) => [
        String(row.id),
        row.side as Party,
      ]),
    );
    return (type) => sides.get(type) ?? EVENT_SIDE[type];
  }

  /** The catalogue by code, for the sample's Article 4 (names and parties). */
  async evidenceByCode() {
    return Object.fromEntries(
      (await this.evidenceTypes(true)).map((row) => [
        String(row.id),
        { name: String(row.name), side: row.side as Party },
      ]),
    );
  }

  /**
   * POST /templates/evidence-types (`milestone-templates:create`). Execution (TV3) and decision
   * (TV5) must know the code before a milestone asking for it can be released.
   */
  async createEvidenceType(actor: Actor, input: CreateEvidenceTypeDto) {
    const now = new Date().toISOString();
    const row: RecordEntity = {
      id: input.type,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
      name: input.name,
      description: input.description ?? "",
      side: input.side,
      active: input.active ?? true,
      origin: "APP",
    };
    await this.repo.mutate(
      EVIDENCE_TYPE_ROWS,
      (items) => {
        if (items.some((item) => item.id === row.id))
          throw new ConflictException(CODES.TEMPLATE_CODE_TAKEN);
        items.push(row);
      },
      adminEntry("CREATE", EVIDENCE_TYPE_ROWS, String(row.id), actor),
    );
    return evidenceTypeView(row);
  }

  /**
   * PATCH /templates/evidence-types/{type} (`milestone-templates:update`), at the version read. A
   * document an active milestone type or workflow still asks for may not be retired.
   */
  async updateEvidenceType(
    actor: Actor,
    type: string,
    input: UpdateEvidenceTypeDto,
  ) {
    if (input.active === false) {
      const [types, workflows] = await Promise.all([
        this.milestoneTypes(),
        this.repo.list(MILESTONE_TEMPLATES),
      ]);
      const used =
        types.some((row) =>
          ((row.eventTypes as string[] | undefined) ?? []).includes(type),
        ) ||
        workflows.some(
          (w) =>
            active(w) &&
            ((w.stages as StageRow[] | undefined) ?? []).some((s) =>
              (s.eventTypes ?? []).includes(type),
            ),
        );
      if (used) throw unprocessable({ active: "EVIDENCE_TYPE_IN_USE" });
    }
    let saved: RecordEntity | undefined;
    await this.repo.mutate(
      EVIDENCE_TYPE_ROWS,
      (items) => {
        const row = items.find((item) => item.id === type);
        if (!row) throw new NotFoundException(CODES.NOT_FOUND);
        if (row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        const { version: _version, ...changes } = input;
        Object.assign(row, changes, {
          version: Number(row.version) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.id,
        });
        saved = { ...row };
      },
      adminEntry("UPDATE", EVIDENCE_TYPE_ROWS, type, actor),
    );
    return evidenceTypeView(saved!);
  }

  /** The codes of the active document types. */
  private async activeDocuments() {
    return (await this.evidenceTypes()).map((row) => String(row.id));
  }

  /**
   * Documents a stage, milestone type or draft milestone asks for: all different, each an active
   * document type (or one in `kept`, already on what is edited, so a retired one may stay).
   */
  async eventProblems(
    eventTypes: string[],
    field = "eventTypes",
    kept: string[] = [],
  ): Promise<Record<string, string>> {
    const known = new Set([...(await this.activeDocuments()), ...kept]);
    return eventTypes.some((event) => !known.has(event)) ||
      new Set(eventTypes).size !== eventTypes.length
      ? { [field]: "INVALID_OPTION" }
      : {};
  }

  /** The codes of a rule set's active milestone types: the only stages decision can release. */
  private async allowedTypes(ruleSetId: string) {
    return (await this.milestoneTypes(ruleSetId)).map((row) =>
      String(row.type),
    );
  }

  /** A contract type by code, or undefined. */
  async type(code: string) {
    return (await this.repo.list(CONTRACT_TYPE_ROWS)).find(
      (row) => row.id === code,
    );
  }

  /** 422 on `field` unless the code names an active type: drafts and templates use only those. */
  async requireActiveType(code: string, field = "type") {
    const row = await this.type(code);
    if (!row || !active(row))
      throw unprocessable({ [field]: "INVALID_OPTION" });
    return row;
  }

  /**
   * The workflow a draft of the type is cut from: the one asked for (an active shared workflow of
   * the type; the draft's own stays usable when it was retired since), else the template's
   * (`preferred`) while it is active and of the type, else the type's default.
   */
  async workflowFor(
    type: string,
    workflowId?: string,
    current?: string,
    preferred?: string,
  ) {
    const [types, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TYPE_ROWS),
      this.repo.list(MILESTONE_TEMPLATES),
    ]);
    // The template's own milestone template, while it is still an active one of the type.
    const fromTemplate =
      workflowId === undefined && preferred
        ? workflows.find(
            (w) =>
              w.id === preferred &&
              w.contractType === type &&
              shared(w) &&
              active(w),
          )
        : undefined;
    if (fromTemplate) return fromTemplate;
    if (workflowId !== undefined) {
      const found = workflows.find(
        (w) =>
          w.id === workflowId &&
          w.contractType === type &&
          shared(w) &&
          (active(w) || w.id === current),
      );
      if (!found) throw unprocessable({ workflowId: "INVALID_OPTION" });
      return found;
    }
    const row = types.find((t) => t.id === type);
    const found = row ? defaultOf(row, workflows) : undefined;
    if (!found) throw new ConflictException(CODES.WORKFLOW_UNAVAILABLE);
    return found;
  }

  /**
   * A template's milestone template: an active shared workflow of the type (422 `workflowId`
   * INVALID_OPTION otherwise, field named as the template sends it).
   */
  async requireTemplateWorkflow(type: string, workflowId: string) {
    const found = (await this.repo.list(MILESTONE_TEMPLATES)).find(
      (w) =>
        w.id === workflowId &&
        w.contractType === type &&
        shared(w) &&
        active(w),
    );
    if (!found) throw unprocessable({ workflowId: "INVALID_OPTION" });
    return found;
  }

  /** The approval tiers drafting checks a contract's policy against, from the lowest value up. */
  async approvalTiers(): Promise<ApprovalTier[]> {
    const row = (await this.repo.list(APPROVAL_TIER_ROWS)).find(
      (item) => item.id === APPROVAL_TIERS_ID,
    );
    const tiers = Array.isArray(row?.tiers)
      ? (row.tiers as ApprovalTier[])
      : DEFAULT_APPROVAL_TIERS;
    return [...tiers].sort(byValue);
  }

  /** GET /templates/approval-tiers: the tiers, with the version an edit sends back. */
  async getApprovalTiers() {
    const row = (await this.repo.list(APPROVAL_TIER_ROWS)).find(
      (item) => item.id === APPROVAL_TIERS_ID,
    );
    return {
      id: APPROVAL_TIERS_ID,
      version: row?.version ?? 1,
      tiers: await this.approvalTiers(),
      updatedAt: row?.updatedAt ?? null,
    };
  }

  /**
   * PUT /templates/approval-tiers (`contract-templates:update`): the whole list. One tier starts
   * at 0 (every contract has a tier), no two at the same value (422 `tiers` TIER_ZERO_MISSING,
   * TIER_DUPLICATE), and a higher value never allows a policy a lower one refuses
   * (TIER_LOOSER_THAN_BELOW: a bigger contract is never checked less).
   */
  async setApprovalTiers(actor: Actor, input: SetApprovalTiersDto) {
    const tiers = input.tiers
      .map((tier) => ({
        aboveVnd: tier.aboveVnd,
        policies: [...new Set(tier.policies)] as string[],
      }))
      .sort(byValue);
    if (new Set(tiers.map((tier) => tier.aboveVnd)).size !== tiers.length)
      throw unprocessable({ tiers: "TIER_DUPLICATE" });
    if (tiers[0].aboveVnd !== "0")
      throw unprocessable({ tiers: "TIER_ZERO_MISSING" });
    tiers.forEach((tier, index) => {
      if (
        index > 0 &&
        tier.policies.some((p) => !tiers[index - 1].policies.includes(p))
      )
        throw unprocessable({
          [`tiers.${index}.policies`]: "TIER_LOOSER_THAN_BELOW",
        });
    });
    await this.repo.mutate(
      APPROVAL_TIER_ROWS,
      (items) => {
        const row = items.find((item) => item.id === APPROVAL_TIERS_ID);
        if (!row) throw new NotFoundException(CODES.NOT_FOUND);
        const version = Number(row.version);
        if (version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, {
          tiers,
          version: version + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.id,
        });
      },
      adminEntry("UPDATE", APPROVAL_TIER_ROWS, APPROVAL_TIERS_ID, actor),
    );
    return this.getApprovalTiers();
  }

  /**
   * GET /templates/{contract-types|milestone-types|evidence-types|workflows}/{id}/history: who
   * changed the catalogue row and when, with the fields each write changed (404 NOT_FOUND for a
   * row that does not exist).
   */
  async history(kind: keyof typeof CATALOG_ROWS, id: string) {
    const resource = CATALOG_ROWS[kind];
    if (!(await this.repo.list(resource)).some((row) => row.id === id))
      throw new NotFoundException(CODES.NOT_FOUND);
    return historyOf(this.repo, resource, id);
  }

  /**
   * DELETE /templates/{workflows|milestone-types|evidence-types}/{id}
   * (`milestone-templates:delete`): only a row made here that nothing uses, as Jira deletes an
   * inactive workflow no scheme uses and Salesforce its unused values; anything else is retired.
   * A workflow is used by a draft cut from it, a contract template, an organisation's copy or as
   * its type's default (409 WORKFLOW_IS_DEFAULT); a milestone type by a stage or a draft's
   * milestone of its rule set; a document type by a milestone type, a stage or a draft's
   * milestone. The sealed log keeps the deleted row's fields.
   */
  async remove(
    kind: "workflows" | "milestone-types" | "evidence-types",
    id: string,
    actor: Actor,
  ) {
    const resource = CATALOG_ROWS[kind];
    const [rows, workflows, drafts, milestoneTypes, templates] =
      await Promise.all([
        this.repo.list(resource),
        this.repo.list(MILESTONE_TEMPLATES),
        this.repo.list(DRAFTS),
        this.repo.list(MILESTONE_TYPE_ROWS),
        this.repo.list(CONTRACT_TEMPLATES),
      ]);
    const row = rows.find(
      (item) => item.id === id && (kind !== "workflows" || shared(item)),
    );
    if (!row) throw new NotFoundException(CODES.NOT_FOUND);
    const stages = (w: RecordEntity) => (w.stages ?? []) as StageRow[];
    const milestones = (d: RecordEntity) =>
      (d.milestones ?? []) as { type: string; eventTypes?: string[] }[];
    let used: boolean;
    if (kind === "workflows") {
      const type = await this.type(String(row.contractType));
      // A seed row is refused below for what it is; one made here may still be the default.
      const madeHere = (row.origin ?? "SEED") !== "SEED";
      if (madeHere && type && defaultOf(type, workflows)?.id === id)
        throw new ConflictException("WORKFLOW_IS_DEFAULT");
      used =
        drafts.some((d) => d.workflowTemplate === id) ||
        templates.some((t) => t.workflowId === id) ||
        workflows.some((w) => w.copiedFrom === id);
    } else if (kind === "milestone-types") {
      const ofSet = (r: RecordEntity) => r.ruleSetId === row.ruleSetId;
      used =
        row.type === CUSTOM_MILESTONE ||
        workflows.some(
          (w) => ofSet(w) && stages(w).some((s) => s.type === row.type),
        ) ||
        drafts.some(
          (d) => ofSet(d) && milestones(d).some((m) => m.type === row.type),
        );
    } else {
      const asks = (eventTypes: unknown) =>
        Array.isArray(eventTypes) && eventTypes.includes(id);
      used =
        milestoneTypes.some((m) => asks(m.eventTypes)) ||
        workflows.some((w) => stages(w).some((s) => asks(s.eventTypes))) ||
        drafts.some((d) => milestones(d).some((m) => asks(m.eventTypes)));
    }
    assertDeletable(row, used);
    await this.repo.mutate(
      resource,
      (items) => {
        const at = items.findIndex((item) => item.id === id);
        if (at < 0) throw new NotFoundException(CODES.NOT_FOUND);
        items.splice(at, 1);
      },
      adminEntry("DELETE", resource, id, actor),
    );
  }

  /** GET /templates/contract-types: the active types, the retired ones too for administrators. */
  async listTypes(includeInactive = false) {
    const [types, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TYPE_ROWS),
      this.repo.list(MILESTONE_TEMPLATES),
    ]);
    return {
      contractTypes: types
        .filter((row) => includeInactive || active(row))
        .sort(byCode)
        .map((row) => typeView(row, workflows)),
    };
  }

  /**
   * GET /templates/rule-sets: the rule set releases types and workflows already use, with the
   * milestone types of each (the catalogue, `milestone-types`), so the administration offers only
   * stages decision can release, and what a ticked milestone of each type starts with.
   */
  async ruleSetOptions() {
    const [types, workflows, catalogue] = await Promise.all([
      this.repo.list(CONTRACT_TYPE_ROWS),
      this.repo.list(MILESTONE_TEMPLATES),
      this.milestoneTypes(),
    ]);
    const releases = new Map<string, string>();
    for (const row of [...types, ...workflows]) {
      const ruleSet = configuredRuleSet(row);
      if (ruleSet && !releases.has(ruleSet.id))
        releases.set(ruleSet.id, ruleSet.version);
    }
    return {
      ruleSets: [...releases]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([ruleSetId, ruleSetVersion]) => ({
          ruleSetId,
          ruleSetVersion,
          milestoneTypes: catalogue
            .filter((row) => row.ruleSetId === ruleSetId)
            .map((row) => String(row.type))
            .sort(),
          milestones: catalogue
            .filter((row) => row.ruleSetId === ruleSetId)
            .map((row) => ({
              type: row.type,
              name: row.name ?? row.type,
              eventTypes: Array.isArray(row.eventTypes) ? row.eventTypes : [],
              latePenalty: row.latePenalty,
              offsetDays: row.offsetDays,
            })),
        })),
    };
  }

  /** The release of a rule set id the catalogue knows, or the version the administrator gave. */
  private async release(ruleSetId: string, version?: string) {
    const { ruleSets } = await this.ruleSetOptions();
    const known = ruleSets.find((r) => r.ruleSetId === ruleSetId);
    const ruleSetVersion = version ?? known?.ruleSetVersion;
    if (!ruleSetVersion) throw unprocessable({ ruleSetVersion: "REQUIRED" });
    return { ruleSetId, ruleSetVersion };
  }

  /** POST /templates/contract-types (`contract-templates:create`): a new type of contract. */
  async createType(actor: Actor, input: CreateContractTypeDto) {
    const release = await this.release(input.ruleSetId, input.ruleSetVersion);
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
      ...release,
      legalProfile: "COMMERCIAL",
      defaultWorkflowId: null,
      active: input.active ?? true,
    };
    await this.repo.mutate(
      CONTRACT_TYPE_ROWS,
      (items) => {
        if (items.some((item) => item.id === row.id))
          throw new ConflictException(CODES.TEMPLATE_CODE_TAKEN);
        items.push(row);
      },
      adminEntry("CREATE", CONTRACT_TYPE_ROWS, String(row.id), actor),
    );
    await this.ensureCustomType(input.ruleSetId);
    return typeView(row, []);
  }

  /**
   * PATCH /templates/contract-types/{code} (`contract-templates:update`), at the version read.
   * The rule set is fixed once the type has workflows: their stages were checked against it.
   */
  async updateType(actor: Actor, code: string, input: UpdateContractTypeDto) {
    const { version, ...sent } = input;
    const changes = Object.fromEntries(
      Object.entries(sent).filter(([, value]) => value !== undefined),
    ) as Omit<UpdateContractTypeDto, "version">;
    const workflows = await this.repo.list(MILESTONE_TEMPLATES);
    const own = workflows.filter((w) => w.contractType === code);
    const current = await this.type(code);
    if (!current) throw new NotFoundException(CODES.NOT_FOUND);
    const movesRuleSet =
      changes.ruleSetId !== undefined &&
      (changes.ruleSetId !== current.ruleSetId ||
        (changes.ruleSetVersion ?? current.ruleSetVersion) !==
          current.ruleSetVersion);
    if (movesRuleSet && own.length)
      throw unprocessable({ ruleSetId: "RULE_SET_IN_USE" });
    const release = movesRuleSet
      ? await this.release(changes.ruleSetId!, changes.ruleSetVersion)
      : {};
    if (
      changes.defaultWorkflowId !== undefined &&
      !own.some(
        (w) => w.id === changes.defaultWorkflowId && shared(w) && active(w),
      )
    )
      throw unprocessable({ defaultWorkflowId: "INVALID_OPTION" });
    let saved: RecordEntity | undefined;
    await this.repo.mutate(
      CONTRACT_TYPE_ROWS,
      (items) => {
        const row = items.find((item) => item.id === code);
        if (!row) throw new NotFoundException(CODES.NOT_FOUND);
        if (row.version !== version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        const { ruleSetId: _id, ruleSetVersion: _v, ...rest } = changes;
        Object.assign(row, rest, release, {
          version: Number(row.version) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.id,
        });
        saved = { ...row };
      },
      adminEntry("UPDATE", CONTRACT_TYPE_ROWS, code, actor),
    );
    return typeView(saved!, workflows);
  }

  /**
   * The stages of a workflow, as the drafter's milestones are checked (BR-A03, BR-A04): numbered
   * 1..n, shares totalling 100.00, due offsets that never go back, documents from the catalogue,
   * and only milestone types the rule set scores.
   */
  private stageProblems(
    stages: StageDto[],
    allowedTypes: string[],
    documents: string[],
  ) {
    const problems: Record<string, string> = {};
    stages.forEach((stage, index) => {
      if (stage.sequence !== index + 1)
        problems[`stages[${index}].sequence`] = "SEQUENCE_GAP";
      if (allowedTypes.length && !allowedTypes.includes(stage.type))
        problems[`stages[${index}].type`] = "MILESTONE_TYPE_NOT_IN_RULE_SET";
      if (stage.eventTypes.some((event) => !documents.includes(event)))
        problems[`stages[${index}].eventTypes`] = "INVALID_OPTION";
      if (index > 0 && stage.offsetDays < stages[index - 1].offsetDays)
        problems[`stages[${index}].offsetDays`] = "DUE_DATE_ORDER";
    });
    const total = stages.reduce(
      (sum, stage) => sum + toCents(stage.paymentPercent),
      0n,
    );
    if (total !== 10000n) problems.stages = "PAYMENT_PERCENT_TOTAL";
    return problems;
  }

  private stagesOf(stages: StageDto[]) {
    return stages.map((stage) => ({
      sequence: stage.sequence,
      type: stage.type,
      name: stage.name.trim(),
      paymentPercent: (Number(toCents(stage.paymentPercent)) / 100).toFixed(2),
      eventTypes: [...new Set(stage.eventTypes)],
      latePenalty: stage.latePenalty,
      offsetDays: stage.offsetDays,
      approval: stage.approval ?? "CONTRACT",
    }));
  }

  /** POST /templates/workflows (`milestone-templates:create`): another workflow of a type. */
  async createWorkflow(actor: Actor, input: CreateWorkflowDto) {
    const type = await this.requireActiveType(
      input.contractType,
      "contractType",
    );
    const problems = this.stageProblems(
      input.stages,
      await this.allowedTypes(String(type.ruleSetId)),
      await this.activeDocuments(),
    );
    if (Object.keys(problems).length) throw unprocessable(problems);
    const now = new Date().toISOString();
    const row: RecordEntity = {
      id: input.id,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
      organizationId: PLATFORM_ORG,
      copiedFrom: null,
      origin: "APP",
      name: input.name,
      description: input.description ?? "",
      contractType: type.id,
      ruleSetId: type.ruleSetId,
      ruleSetVersion: type.ruleSetVersion,
      stages: this.stagesOf(input.stages),
      active: input.active ?? true,
    };
    await this.repo.mutate(
      MILESTONE_TEMPLATES,
      (items) => {
        if (items.some((item) => item.id === row.id))
          throw new ConflictException(CODES.TEMPLATE_CODE_TAKEN);
        items.push(row);
      },
      adminEntry("CREATE", MILESTONE_TEMPLATES, String(row.id), actor),
    );
    return workflowView(row);
  }

  /**
   * PATCH /templates/workflows/{id} (`milestone-templates:update`), at the version read. Drafts
   * already cut keep their milestones; the type's default may not be retired.
   */
  async updateWorkflow(actor: Actor, id: string, input: UpdateWorkflowDto) {
    const workflows = await this.repo.list(MILESTONE_TEMPLATES);
    const current = workflows.find((w) => w.id === id && shared(w));
    if (!current) throw new NotFoundException(CODES.NOT_FOUND);
    if (input.stages) {
      const problems = this.stageProblems(
        input.stages,
        await this.allowedTypes(String(current.ruleSetId)),
        // A document retired since may stay on the stages that already ask for it.
        [
          ...(await this.activeDocuments()),
          ...(current.stages as StageRow[]).flatMap((s) => s.eventTypes),
        ],
      );
      if (Object.keys(problems).length) throw unprocessable(problems);
    }
    if (input.active === false) {
      const type = await this.type(String(current.contractType));
      if (type && defaultOf(type, workflows)?.id === id)
        throw unprocessable({ active: "WORKFLOW_IS_DEFAULT" });
    }
    let saved: RecordEntity | undefined;
    await this.repo.mutate(
      MILESTONE_TEMPLATES,
      (items) => {
        const row = items.find((item) => item.id === id);
        if (!row) throw new NotFoundException(CODES.NOT_FOUND);
        if (row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && {
            description: input.description,
          }),
          ...(input.active !== undefined && { active: input.active }),
          ...(input.stages && { stages: this.stagesOf(input.stages) }),
          version: Number(row.version) + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.id,
        });
        saved = { ...row };
      },
      adminEntry("UPDATE", MILESTONE_TEMPLATES, id, actor),
    );
    return workflowView(saved!);
  }
}
