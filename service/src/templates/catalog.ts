import {
  ConflictException,
  ForbiddenException,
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
  TERM_STANDARD_ROWS,
  contractTypeSeeds,
  PREVIOUS_TYPE_DESCRIPTIONS,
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
  SetTermStandardsDto,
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
import {
  CUSTOM_MILESTONE_DESCRIPTION,
  MILESTONE_DESCRIPTIONS,
  PREVIOUS_MILESTONE_DESCRIPTIONS,
  refreshedDescription,
} from "./milestone-descriptions";
import { adminEntry, assertDeletable, DRAFTS, historyOf } from "./history";
import { DEFAULT_APPROVAL_TIERS, type ApprovalTier } from "../contracts/legal";
import {
  DEFAULT_TERM_STANDARDS,
  fallbackProblem,
  STANDARD_FIELD_NAMES,
  type TermStandard,
} from "../contracts/standards";

/** The platform's own settings row, every company's until its administrator sets its own. */
export const DEFAULT_SETTINGS = APPROVAL_TIERS_ID;

/**
 * The settings row a caller reads and edits: the platform's staff (SYSTEM_ADMIN) the default, a
 * company's people (ORG_ADMIN edits, CONTRACT_OWNER reads) their company's, as each customer's
 * administrator sets its own approval rules and playbook in Ironclad or Coupa.
 */
export const settingsOwner = (actor: Actor) =>
  actor.organizationId === PLATFORM_ORG
    ? DEFAULT_SETTINGS
    : actor.organizationId;

/** A settings row's id: the owner's, or the owner's for one contract type (`B010:SERVICES`). */
const settingsId = (owner: string, type?: string) =>
  type ? `${owner}:${type}` : owner;

/** Per-company settings: the collection and the field holding the value. */
const SETTINGS = {
  "approval-tiers": { resource: APPROVAL_TIER_ROWS, key: "tiers" },
  "term-standards": { resource: TERM_STANDARD_ROWS, key: "standards" },
} as const;
type SettingsKind = keyof typeof SETTINGS;

/** A contract type as GET /templates/contract-types and the administration show it. */
const typeView = (
  row: RecordEntity,
  workflows: RecordEntity[],
  organizationId?: string,
) => ({
  code: row.code ?? row.id,
  organizationId: ownerOf(row),
  version: row.version,
  name: row.name,
  description: row.description ?? "",
  ruleSetId: row.ruleSetId,
  ruleSetVersion: row.ruleSetVersion,
  legalProfile: row.legalProfile ?? "COMMERCIAL",
  defaultWorkflowId: defaultOf(row, workflows, organizationId)?.id ?? null,
  workflowCount: workflows.filter(
    (w) => w.contractType === row.id && visibleTo(organizationId)(w),
  ).length,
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
  organizationId: ownerOf(row),
  copiedFrom: row.copiedFrom ?? null,
  active: row.active !== false,
  origin: row.origin ?? "SEED",
  stages: row.stages,
  updatedAt: row.updatedAt,
});

/** The company a catalogue row belongs to; rows written before companies had their own are shared. */
export const ownerOf = (row: RecordEntity) =>
  String(row.organizationId ?? PLATFORM_ORG);
const shared = (row: RecordEntity) => ownerOf(row) === PLATFORM_ORG;
/**
 * Rows a company works with: the shared ones and its own (Oracle's global and local libraries,
 * each customer's own types and templates in Ironclad). No company: the shared ones only.
 */
export const visibleTo = (organizationId?: string) => (row: RecordEntity) =>
  shared(row) ||
  (!!organizationId &&
    organizationId !== PLATFORM_ORG &&
    ownerOf(row) === organizationId);
/**
 * A row the caller may change: the platform's staff the shared ones, a company's administrator
 * its company's (404 otherwise, so another company's rows are not revealed).
 */
export function assertOwns(actor: Actor, row: RecordEntity | undefined) {
  if (!row || ownerOf(row) !== actor.organizationId)
    throw new NotFoundException(CODES.NOT_FOUND);
  return row;
}

/**
 * Document types stay the platform's: execution (TV4) and decision (TV5) must handle each one,
 * so a company picks from them but adds none (403 EVIDENCE_TYPES_PLATFORM_ONLY).
 */
function platformOnly(actor: Actor) {
  if (actor.organizationId !== PLATFORM_ORG)
    throw new ForbiddenException(CODES.EVIDENCE_TYPES_PLATFORM_ONLY);
}
const active = (row: RecordEntity) => row.active !== false;
const byCode = (a: RecordEntity, b: RecordEntity) =>
  String(a.id).localeCompare(String(b.id));

/** The workflow a new draft of the type starts from: the chosen default, else the first active. */
function defaultOf(
  type: RecordEntity,
  workflows: RecordEntity[],
  organizationId?: string,
) {
  const own = workflows
    .filter(
      (w) =>
        w.contractType === type.id && visibleTo(organizationId)(w) && active(w),
    )
    // The shared ones first: a company's type has only its own.
    .sort((a, b) => Number(!shared(a)) - Number(!shared(b)) || byCode(a, b));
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
  organizationId: ownerOf(row),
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
  "term-standards": TERM_STANDARD_ROWS,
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
      // Seed types with no description, or one an earlier seed wrote, get the current text; one an
      // administrator wrote stays.
      for (const item of items) {
        if (item.origin !== "SEED") continue;
        const code = String(item.id);
        const text = refreshedDescription(
          item.description,
          TYPE_DESCRIPTIONS[code],
          PREVIOUS_TYPE_DESCRIPTIONS[code],
        );
        if (text !== undefined) item.description = text;
      }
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
    // The platform's playbook, once: every company's until its administrator sets its own.
    await this.repo.mutate(TERM_STANDARD_ROWS, (items) => {
      if (!items.some((item) => item.id === DEFAULT_SETTINGS))
        items.push({
          id: DEFAULT_SETTINGS,
          ...stamp,
          standards: structuredClone(DEFAULT_TERM_STANDARDS),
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
          // A seeded type with no description, or one an earlier seed wrote, gets the current
          // text; one an administrator wrote stays.
          if (found) {
            const text =
              found.origin === "SEED"
                ? refreshedDescription(
                    found.description,
                    MILESTONE_DESCRIPTIONS[stage.type],
                    PREVIOUS_MILESTONE_DESCRIPTIONS[stage.type],
                  )
                : undefined;
            if (text !== undefined) found.description = text;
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
      const found = items.find((item) => item.id === id);
      if (found) {
        const text =
          found.origin === "SEED"
            ? refreshedDescription(
                found.description,
                CUSTOM_MILESTONE_DESCRIPTION,
                PREVIOUS_MILESTONE_DESCRIPTIONS[CUSTOM_MILESTONE],
              )
            : undefined;
        if (text !== undefined) found.description = text;
        return;
      }
      items.push({
        id,
        ...(stamp ?? { version: 1, createdAt: now, updatedAt: now }),
        type: CUSTOM_MILESTONE,
        ruleSetId,
        name: "Mốc khác",
        description: CUSTOM_MILESTONE_DESCRIPTION,
        eventTypes: ["ACCEPTANCE"],
        latePenalty: false,
        offsetDays: 3650,
        active: true,
        origin: "SEED",
      });
    });
  }

  /** The milestone types of a rule set (every rule set when none), active ones unless asked. */
  async milestoneTypes(
    ruleSetId?: string,
    includeInactive = false,
    organizationId?: string,
  ) {
    return (await this.repo.list(MILESTONE_TYPE_ROWS))
      .filter(
        (row) =>
          (!ruleSetId || row.ruleSetId === ruleSetId) &&
          (includeInactive || active(row)) &&
          visibleTo(organizationId)(row),
      )
      .sort(byOrder);
  }

  /** GET /templates/milestone-types: the shared types and the caller's company's. */
  async listMilestoneTypes(
    actor: Actor,
    ruleSetId?: string,
    includeInactive = false,
  ) {
    return {
      milestoneTypes: (
        await this.milestoneTypes(
          ruleSetId,
          includeInactive,
          actor.organizationId,
        )
      ).map(milestoneTypeView),
    };
  }

  /**
   * POST /templates/milestone-types (`milestone-templates:create`): a milestone type of a rule set
   * the catalogue knows. Decision must hold rules for it, or its milestones cannot be released.
   */
  async createMilestoneType(actor: Actor, input: CreateMilestoneTypeDto) {
    const { ruleSets } = await this.ruleSetOptions(actor.organizationId);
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
      // A company's own milestone type: decision scores it by the rule set's generic rules.
      organizationId: actor.organizationId,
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
    assertOwns(
      actor,
      (await this.repo.list(MILESTONE_TYPE_ROWS)).find((row) => row.id === id),
    );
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
    platformOnly(actor);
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
    platformOnly(actor);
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
  private async allowedTypes(ruleSetId: string, organizationId?: string) {
    return (await this.milestoneTypes(ruleSetId, false, organizationId)).map(
      (row) => String(row.type),
    );
  }

  /** A contract type by code the company may use (any, when none is named), or undefined. */
  async type(code: string, organizationId?: string | null) {
    return (await this.repo.list(CONTRACT_TYPE_ROWS)).find(
      (row) =>
        row.id === code &&
        (organizationId === null || visibleTo(organizationId)(row)),
    );
  }

  /**
   * 422 on `field` unless the code names an active type the company may use: drafts and
   * templates use only those.
   */
  async requireActiveType(
    code: string,
    field = "type",
    organizationId?: string,
  ) {
    const row = await this.type(code, organizationId);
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
    organizationId?: string,
  ) {
    const usable = visibleTo(organizationId);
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
              usable(w) &&
              active(w),
          )
        : undefined;
    if (fromTemplate) return fromTemplate;
    if (workflowId !== undefined) {
      const found = workflows.find(
        (w) =>
          w.id === workflowId &&
          w.contractType === type &&
          usable(w) &&
          (active(w) || w.id === current),
      );
      if (!found) throw unprocessable({ workflowId: "INVALID_OPTION" });
      return found;
    }
    const row = types.find((t) => t.id === type);
    const found = row ? defaultOf(row, workflows, organizationId) : undefined;
    if (!found) throw new ConflictException(CODES.WORKFLOW_UNAVAILABLE);
    return found;
  }

  /**
   * A template's milestone template: an active shared workflow of the type (422 `workflowId`
   * INVALID_OPTION otherwise, field named as the template sends it).
   */
  async requireTemplateWorkflow(
    type: string,
    workflowId: string,
    organizationId?: string,
  ) {
    const found = (await this.repo.list(MILESTONE_TEMPLATES)).find(
      (w) =>
        w.id === workflowId &&
        w.contractType === type &&
        visibleTo(organizationId)(w) &&
        active(w),
    );
    if (!found) throw unprocessable({ workflowId: "INVALID_OPTION" });
    return found;
  }

  /** A company's own settings row, or the platform's default. */
  private async settingsRow(kind: SettingsKind, owner: string) {
    return (await this.repo.list(SETTINGS[kind].resource)).find(
      (item) => item.id === owner,
    );
  }

  /**
   * The value a company works with, for a contract type when given: the company's for the type,
   * the company's, the platform's for the type, the platform's, else the built-in one. `skip`
   * leaves one row out (what applies once that row is removed).
   */
  private async effective<T>(
    kind: SettingsKind,
    organizationId: string | undefined,
    builtIn: T,
    type?: string,
    skip?: string,
  ): Promise<{ value: T; row: RecordEntity | undefined; own: boolean }> {
    const { resource, key } = SETTINGS[kind];
    const company =
      organizationId && organizationId !== PLATFORM_ORG
        ? organizationId
        : undefined;
    const ids = [
      company && type ? settingsId(company, type) : undefined,
      company,
      type ? settingsId(DEFAULT_SETTINGS, type) : undefined,
      DEFAULT_SETTINGS,
    ].filter((id): id is string => !!id && id !== skip);
    const rows = await this.repo.list(resource);
    for (const id of ids) {
      const row = rows.find((item) => item.id === id);
      if (row && Array.isArray(row[key]))
        return { value: row[key] as T, row, own: id === company };
    }
    return { value: builtIn, row: undefined, own: false };
  }

  /**
   * GET /templates/{approval-tiers|term-standards}: the caller's settings (their company's, the
   * default for the platform's staff), for one contract type when given, with the version an edit
   * sends back: 0 while it still follows what applies above it (`inherited`), which comes along
   * as `default` so the screen can compare. `customTypes`: the types with a row of their own.
   */
  private async readSettings<T>(
    kind: SettingsKind,
    actor: Actor,
    builtIn: T,
    type?: string,
  ) {
    const owner = settingsOwner(actor);
    const id = settingsId(owner, type);
    const company = owner === DEFAULT_SETTINGS ? undefined : owner;
    const own = await this.settingsRow(kind, id);
    const mine = await this.effective(kind, company, builtIn, type);
    const above = await this.effective(kind, company, builtIn, type, id);
    const root = id === DEFAULT_SETTINGS;
    const inherited = !root && !own;
    const prefix = `${owner}:`;
    return {
      id,
      type: type ?? null,
      version: inherited ? 0 : Number(own?.version ?? 1),
      value: mine.value,
      inherited,
      ...(root ? {} : { default: above.value }),
      updatedAt: inherited ? null : (own?.updatedAt ?? null),
      customTypes: (await this.repo.list(SETTINGS[kind].resource))
        .map((row) => String(row.id))
        .filter((rowId) => rowId.startsWith(prefix))
        .map((rowId) => rowId.slice(prefix.length)),
    };
  }

  /**
   * PUT: the caller's own row. A company setting it for the first time sends version 0 and gets
   * a row of its own; afterwards the version read (409 VERSION_CONFLICT otherwise).
   */
  private async writeSettings(
    kind: SettingsKind,
    actor: Actor,
    value: unknown[],
    version: number,
    type?: string,
  ) {
    const owner = settingsId(settingsOwner(actor), type);
    const { resource, key } = SETTINGS[kind];
    // A company's first row of its own is a creation in the history.
    const created = !(await this.settingsRow(kind, owner));
    await this.repo.mutate(
      resource,
      (items) => {
        const row = items.find((item) => item.id === owner);
        const now = new Date().toISOString();
        if (!row) {
          if (owner === DEFAULT_SETTINGS)
            throw new NotFoundException(CODES.NOT_FOUND);
          if (version !== 0)
            throw new ConflictException(CODES.VERSION_CONFLICT);
          items.push({
            id: owner,
            organizationId: settingsOwner(actor),
            ...(type ? { contractType: type } : {}),
            version: 1,
            createdAt: now,
            updatedAt: now,
            updatedBy: actor.id,
            [key]: value,
            origin: "APP",
          });
          return;
        }
        if (Number(row.version) !== version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, {
          [key]: value,
          version: Number(row.version) + 1,
          updatedAt: now,
          updatedBy: actor.id,
        });
      },
      adminEntry(created ? "CREATE" : "UPDATE", resource, owner, actor),
    );
  }

  /** DELETE: a company goes back to the platform's default (409 SETTINGS_IS_DEFAULT for it). */
  private async resetSettings(kind: SettingsKind, actor: Actor, type?: string) {
    const owner = settingsId(settingsOwner(actor), type);
    if (owner === DEFAULT_SETTINGS)
      throw new ConflictException(CODES.SETTINGS_IS_DEFAULT);
    const { resource } = SETTINGS[kind];
    if (!(await this.settingsRow(kind, owner))) return;
    await this.repo.mutate(
      resource,
      (items) => {
        const index = items.findIndex((item) => item.id === owner);
        if (index >= 0) items.splice(index, 1);
      },
      adminEntry("DELETE", resource, owner, actor),
    );
  }

  /** History of the caller's own settings row (empty while a company follows the default). */
  async settingsHistory(kind: SettingsKind, actor: Actor, type?: string) {
    if (type) await this.requireSettingsType(actor, type);
    return historyOf(
      this.repo,
      SETTINGS[kind].resource,
      settingsId(settingsOwner(actor), type),
    );
  }

  /** A contract type a playbook may be set for: one the caller's company uses (422 otherwise). */
  private async requireSettingsType(actor: Actor, type: string) {
    if (!(await this.type(type, actor.organizationId)))
      throw unprocessable({ type: "INVALID_OPTION" });
  }

  /** The approval tiers a buyer's drafts are checked against, from the lowest value up. */
  async approvalTiers(organizationId?: string): Promise<ApprovalTier[]> {
    const { value } = await this.effective(
      "approval-tiers",
      organizationId,
      DEFAULT_APPROVAL_TIERS,
    );
    return [...value].sort(byValue);
  }

  /** GET /templates/approval-tiers: the caller's tiers (`readSettings`). */
  async getApprovalTiers(actor: Actor) {
    const read = await this.readSettings(
      "approval-tiers",
      actor,
      DEFAULT_APPROVAL_TIERS,
    );
    const { value, ...rest } = read;
    return { ...rest, tiers: [...value].sort(byValue) };
  }

  /**
   * PUT /templates/approval-tiers (`contract-templates:update`; ORG_ADMIN: their company's): the
   * whole list. One tier starts at 0 (every contract has a tier), no two at the same value (422
   * `tiers` TIER_ZERO_MISSING, TIER_DUPLICATE), and a higher value never allows a policy a lower
   * one refuses (TIER_LOOSER_THAN_BELOW: a bigger contract is never checked less).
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
    await this.writeSettings("approval-tiers", actor, tiers, input.version);
    return this.getApprovalTiers(actor);
  }

  /** DELETE /templates/approval-tiers: the company follows the platform's tiers again. */
  async resetApprovalTiers(actor: Actor) {
    await this.resetSettings("approval-tiers", actor);
    return this.getApprovalTiers(actor);
  }

  /** The playbook a buyer's drafts are compared with (`termWarnings`). */
  async termStandards(
    organizationId?: string,
    type?: string,
  ): Promise<TermStandard[]> {
    return (
      await this.effective(
        "term-standards",
        organizationId,
        DEFAULT_TERM_STANDARDS,
        type,
      )
    ).value;
  }

  /** GET /templates/term-standards: the caller's playbook, for one type when given. */
  async getTermStandards(actor: Actor, type?: string) {
    if (type) await this.requireSettingsType(actor, type);
    const { value, ...rest } = await this.readSettings(
      "term-standards",
      actor,
      DEFAULT_TERM_STANDARDS,
      type,
    );
    return { ...rest, standards: value };
  }

  /**
   * PUT /templates/term-standards (`contract-templates:update`; ORG_ADMIN: their company's): the
   * whole playbook, one position per term at most (422 `standards` TERM_DUPLICATE), a fallback
   * never stricter than its standard (`standards.<i>.fallback` TERM_FALLBACK_STRICTER).
   */
  async setTermStandards(
    actor: Actor,
    input: SetTermStandardsDto,
    type?: string,
  ) {
    if (type) await this.requireSettingsType(actor, type);
    if (
      new Set(input.standards.map((row) => row.field)).size !==
      input.standards.length
    )
      throw unprocessable({ standards: "TERM_DUPLICATE" });
    const standards: TermStandard[] = STANDARD_FIELD_NAMES.flatMap((field) => {
      const row = input.standards.find((item) => item.field === field);
      return row
        ? [
            {
              field,
              standard: row.standard,
              fallback: row.fallback || null,
              ...(row.note?.trim() ? { note: row.note.trim() } : {}),
            },
          ]
        : [];
    });
    standards.forEach((row) => {
      const problem = fallbackProblem(row);
      if (problem)
        throw unprocessable({
          [`standards.${input.standards.findIndex((item) => item.field === row.field)}.fallback`]:
            problem,
        });
    });
    await this.writeSettings(
      "term-standards",
      actor,
      standards,
      input.version,
      type,
    );
    return this.getTermStandards(actor, type);
  }

  /** DELETE /templates/term-standards: the company follows the platform's playbook again. */
  async resetTermStandards(actor: Actor, type?: string) {
    if (type) await this.requireSettingsType(actor, type);
    await this.resetSettings("term-standards", actor, type);
    return this.getTermStandards(actor, type);
  }

  /**
   * GET /templates/{contract-types|milestone-types|evidence-types|workflows}/{id}/history: who
   * changed the catalogue row and when, with the fields each write changed (404 NOT_FOUND for a
   * row that does not exist).
   */
  async history(
    kind: keyof typeof CATALOG_ROWS,
    id: string,
    organizationId?: string,
  ) {
    const resource = CATALOG_ROWS[kind];
    if (
      !(await this.repo.list(resource)).some(
        (row) => row.id === id && visibleTo(organizationId)(row),
      )
    )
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
    if (kind === "evidence-types") platformOnly(actor);
    const row = assertOwns(
      actor,
      rows.find((item) => item.id === id),
    );
    const stages = (w: RecordEntity) => (w.stages ?? []) as StageRow[];
    const milestones = (d: RecordEntity) =>
      (d.milestones ?? []) as { type: string; eventTypes?: string[] }[];
    let used: boolean;
    if (kind === "workflows") {
      const type = await this.type(String(row.contractType), null);
      // A seed row is refused below for what it is; one made here may still be the default.
      const madeHere = (row.origin ?? "SEED") !== "SEED";
      if (
        madeHere &&
        type &&
        defaultOf(type, workflows, ownerOf(row))?.id === id
      )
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

  /**
   * GET /templates/contract-types: the active types the company may use (shared and its own), the
   * retired ones too for administrators.
   */
  async listTypes(includeInactive = false, organizationId?: string) {
    const [types, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TYPE_ROWS),
      this.repo.list(MILESTONE_TEMPLATES),
    ]);
    return {
      contractTypes: types
        .filter(
          (row) =>
            (includeInactive || active(row)) && visibleTo(organizationId)(row),
        )
        .sort(byCode)
        .map((row) => typeView(row, workflows, organizationId)),
    };
  }

  /**
   * GET /templates/rule-sets: the rule set releases types and workflows already use, with the
   * milestone types of each (the catalogue, `milestone-types`), so the administration offers only
   * stages decision can release, and what a ticked milestone of each type starts with.
   */
  async ruleSetOptions(organizationId?: string) {
    const [types, workflows, catalogue] = await Promise.all([
      this.repo.list(CONTRACT_TYPE_ROWS),
      this.repo.list(MILESTONE_TEMPLATES),
      this.milestoneTypes(undefined, false, organizationId),
    ]);
    const releases = new Map<string, string>();
    // The releases come from the shared rows: a company builds on the platform's rule sets.
    for (const row of [...types, ...workflows].filter(shared)) {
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
      // The platform's staff add a shared type, a company's administrator one of its own.
      organizationId: actor.organizationId,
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
    return typeView(row, [], actor.organizationId);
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
    const current = assertOwns(actor, await this.type(code, null));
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
        (w) =>
          w.id === changes.defaultWorkflowId &&
          ownerOf(w) === ownerOf(current) &&
          active(w),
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
    return typeView(saved!, workflows, actor.organizationId);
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
      actor.organizationId,
    );
    const problems = this.stageProblems(
      input.stages,
      await this.allowedTypes(String(type.ruleSetId), actor.organizationId),
      await this.activeDocuments(),
    );
    if (Object.keys(problems).length) throw unprocessable(problems);
    if (
      input.copiedFrom &&
      !(await this.repo.list(MILESTONE_TEMPLATES)).some(
        (w) =>
          w.id === input.copiedFrom &&
          w.contractType === type.id &&
          visibleTo(actor.organizationId)(w),
      )
    )
      throw unprocessable({ copiedFrom: "INVALID_OPTION" });
    const now = new Date().toISOString();
    const row: RecordEntity = {
      id: input.id,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
      organizationId: actor.organizationId,
      copiedFrom: input.copiedFrom ?? null,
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
    const current = assertOwns(
      actor,
      workflows.find((w) => w.id === id),
    );
    if (input.stages) {
      const problems = this.stageProblems(
        input.stages,
        await this.allowedTypes(String(current.ruleSetId), ownerOf(current)),
        // A document retired since may stay on the stages that already ask for it.
        [
          ...(await this.activeDocuments()),
          ...(current.stages as StageRow[]).flatMap((s) => s.eventTypes),
        ],
      );
      if (Object.keys(problems).length) throw unprocessable(problems);
    }
    if (input.active === false) {
      const type = await this.type(String(current.contractType), null);
      if (type && defaultOf(type, workflows, ownerOf(current))?.id === id)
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
