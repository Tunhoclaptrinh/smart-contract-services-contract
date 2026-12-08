import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  BaseService,
  ListQueryError,
  can,
  draftProblems,
  enqueue,
  runList,
  type ListSpec,
  OUTBOX,
  Repository,
  type Actor,
  type RecordEntity,
} from "@sc/nest-common";
import { configuredRuleSet } from "../templates/rule-sets";
import { TemplatesService } from "../templates/templates.service";
import type { Stage } from "./schedule";
import { cutMilestones } from "./schedule";
import {
  applyMilestoneEdits,
  milestoneProblems,
  type RemovedMilestone,
  type Milestone,
} from "./milestones";
import {
  executorProblems,
  memberProblems,
  sodProblems,
  type SideOf,
  type Member,
  type Party,
} from "./members";
import { transitionEvents } from "./events";
import {
  DEFAULT_PAYMENT_TERMS,
  legalProfileOf,
  approvalPolicyProblems,
  type ApprovalTier,
  penaltyCapProblems,
} from "./legal";
import { PACKAGE_STATES, toPackageTerms } from "./package";
import { reviewProblems } from "./review";
import { canTransition, TRANSITIONS, type Action } from "./transitions";
import {
  type CommentDto,
  type CreateContractDto,
  type ListContractsDto,
  type SignerDto,
  type TransitionDto,
  type PendingSupplierDto,
  type UpdateContractDto,
  type UpdateMembersDto,
  type UpdateMilestonesDto,
} from "./dto";
import {
  approvalCovers,
  termWarnings,
  unacceptable,
  type DeviationReview,
  type TermWarning,
  type StandardField,
} from "./standards";
import { CODES, unprocessable } from "./errors";
import { upgradeContractMoney } from "./money";

export const CONTRACT_DRAFTS = "contract-drafts";
/**
 * Review comments, one record each. Not declared in resources.json on purpose: the generic
 * /resources CRUD would list every contract's comments, past BR-A01.
 */
export const COMMENTS = "comments";
/** States in which the parties still discuss the terms; from AGREED on the thread is closed. */
const COMMENTABLE = new Set(["DRAFT", "IN_REVIEW", "CHANGES_REQUESTED"]);
/** States in which the terms may still change (PHAN_TICH_THIET_KE.md §5.1). */
const EDITABLE = new Set(["DRAFT", "CHANGES_REQUESTED"]);
const MAX_SIGNERS = 4;

type Signer = { party: "BUYER" | "SUPPLIER"; userId: string };
type Confirmation = {
  party: Party;
  organizationId: string;
  userId: string;
  contractVersion: number;
  confirmedAt: string;
};

/** A stale version: a confirmation of terms that changed is reset (BR-A08), else a conflict. */
const staleCode = (action: Action) =>
  action === "CONFIRM" ? CODES.CONFIRMATION_RESET : CODES.VERSION_CONFLICT;

/**
 * BR-A01: only members see a contract, and the supplier's members only once it was sent for
 * review (`sentForReview`, kept after a cancel; a draft cancelled before review stays the buyer's).
 * Anyone else gets 404, so its existence is not revealed.
 */
export function canSee(actor: Actor, row: RecordEntity) {
  const members = (row.members ?? []) as Member[];
  if (!members.some((member) => member.userId === actor.id)) return false;
  return (
    actor.organizationId === row.organizationId || row.sentForReview === true
  );
}

/**
 * The party the caller acts for, from their company (never from what the client sends): the
 * buyer's or the supplier's, none for anyone else.
 */
function partyOf(actor: Actor, row: RecordEntity): Party | undefined {
  if (actor.organizationId === row.organizationId) return "BUYER";
  if (actor.organizationId === row.supplierId) return "SUPPLIER";
  return undefined;
}

/** The signed organization claim may fall back to its id when no display name is known. */
export function organizationName(actor: Actor): string | undefined {
  const name = actor.roleChipOrganization?.trim();
  return name && name !== actor.organizationId ? name : undefined;
}

/**
 * Whether the next step of a contract is the caller's (the list's "your turn"): the buyer's
 * drafters edit an open draft; in review, a member whose party has not confirmed the version
 * shown; while signing, a signer.
 */
function yourTurn(actor: Actor, row: RecordEntity): boolean {
  const party = partyOf(actor, row);
  if (!party) return false;
  switch (row.state) {
    case "DRAFT":
    case "CHANGES_REQUESTED":
      return party === "BUYER" && can(actor.role, "contracts:draft-write");
    case "IN_REVIEW":
      return !((row.confirmations ?? []) as Confirmation[]).some(
        (item) => item.party === party && item.contractVersion === row.version,
      );
    case "AGREED":
    case "SIGNING":
      return ((row.signers ?? []) as Signer[]).some(
        (signer) => signer.userId === actor.id,
      );
    default:
      return false;
  }
}

/** A row of GET /contracts: the summary, the names stored with it and the caller's turn. */
export interface ListRow {
  id: string;
  code: unknown;
  title: unknown;
  state: unknown;
  type: unknown;
  organizationId: unknown;
  supplierId: unknown;
  valueVnd: unknown;
  startDate: unknown;
  endDate: unknown;
  version: number;
  updatedAt: unknown;
  buyerName: string | null;
  supplierName: string | null;
  approvalPolicy: unknown;
  yourTurn: boolean;
}

/** The fields of GET /contracts for the shared list engine. */
const CONTRACT_LIST: ListSpec<ListRow> = {
  fields: {
    contract: { value: (r) => String(r.code), filter: "contains", sort: true },
    buyer: {
      value: (r) => r.buyerName ?? String(r.organizationId),
      filter: "eq",
      sort: true,
      facet: true,
    },
    supplier: {
      value: (r) => r.supplierName ?? String(r.supplierId),
      filter: "eq",
      sort: true,
      facet: true,
    },
    type: { value: (r) => String(r.type), filter: "eq", facet: true },
    policy: {
      value: (r) => String(r.approvalPolicy),
      filter: "eq",
      facet: true,
    },
    status: { value: (r) => String(r.state), filter: "eq", facet: true },
    yourTurn: { value: (r) => r.yourTurn, filter: "eq", facet: true },
    valueVnd: {
      // Whole VND as text: padded so "900000000" sorts before "1000000000".
      value: (r) => String(r.valueVnd ?? "").padStart(16, "0"),
      sort: true,
    },
    startDate: { value: (r) => String(r.startDate), sort: true },
    updatedAt: { value: (r) => String(r.updatedAt), sort: true },
  },
  search: (r) => [
    String(r.code),
    String(r.title),
    r.buyerName,
    r.supplierName,
    String(r.organizationId),
    String(r.supplierId),
  ],
  defaultSort: { by: "updatedAt", order: "desc" },
};

/**
 * Signers of a draft: at most four, both parties when there is more than one, each person once. A
 * draft may have none yet; sending it for review (task 7) requires at least one.
 */
function signerProblems(signers: Signer[] | undefined): Record<string, string> {
  if (!signers?.length) return {};
  if (signers.length > MAX_SIGNERS) return { signers: CODES.SIGNER_COUNT };
  const ids = signers.map((signer) => signer.userId.trim());
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length)
    return { signers: CODES.INVALID_SIGNER };
  const parties = new Set(signers.map((signer) => signer.party));
  if (signers.length > 1 && parties.size < 2)
    return { signers: CODES.SIGNERS_BOTH_SIDES };
  return {};
}

/**
 * The terms checked on every write: the chassis' draft rules, the legal cap of the type's profile
 * (BR-A05, in place of the chassis' fixed 8%), signers and the supplier.
 */
function termProblems(
  actor: Actor,
  terms: Record<string, unknown>,
  approvalTiers: ApprovalTier[],
) {
  const problems: Record<string, string> = {
    ...draftProblems({
      title: String(terms.title ?? ""),
      valueVnd: String(terms.valueVnd ?? ""),
      startDate: String(terms.startDate ?? ""),
      endDate: String(terms.endDate ?? ""),
      graceDays: Number(terms.graceDays),
      penaltyRatePct: String(terms.penaltyRatePct ?? ""),
      maxPenaltyPct: String(terms.maxPenaltyPct ?? ""),
      paymentTermDays: terms.paymentTermDays as number | null | undefined,
      latePaymentRatePct: terms.latePaymentRatePct as string | null | undefined,
    }),
    ...signerProblems(terms.signers as Signer[] | undefined),
  };
  // The shared check caps the penalty at a fixed 8%; the legal profile of the type decides instead.
  if (problems.maxPenaltyPct === CODES.PENALTY_CAP)
    delete problems.maxPenaltyPct;
  if (!problems.maxPenaltyPct)
    Object.assign(
      problems,
      penaltyCapProblems(String(terms.type), String(terms.maxPenaltyPct)),
    );
  Object.assign(
    problems,
    approvalPolicyProblems(terms.valueVnd, terms.approvalPolicy, approvalTiers),
  );
  // A supplier company, or one with no account yet that the draft names until it registers.
  if (!terms.supplierId && !terms.pendingSupplier)
    problems.supplierId = "REQUIRED";
  // The supplier is another company than the buyer drafting the contract.
  if (terms.supplierId === actor.organizationId)
    problems.supplierId = CODES.INVALID_SUPPLIER;
  return problems;
}

/**
 * Members after the milestones were cut again: a duty on a milestone the new workflow does not
 * have is dropped. Milestones left without an executor are caught when the draft is sent for
 * review (BR-A06).
 */
/** Duties moved to the milestones' new numbers; those of a milestone no longer there dropped. */
const renumberDuties = (members: Member[], renumbered: Map<number, number>) =>
  members.map((member) => ({
    ...member,
    duties: member.duties
      .filter((duty) => renumbered.has(duty.sequence))
      .map((duty) => ({
        ...duty,
        sequence: renumbered.get(duty.sequence)!,
      })),
  }));

const withoutStaleDuties = (members: Member[], sequences: number[]) =>
  members.map((member) => ({
    ...member,
    duties: member.duties.filter((duty) => sequences.includes(duty.sequence)),
  }));

/** A supplier with no account yet, trimmed; the email is optional. */
export interface PendingSupplier {
  name: string;
  taxCode: string;
  email: string | null;
}
const pendingSupplierOf = (
  input: PendingSupplierDto | undefined,
): PendingSupplier | null =>
  input
    ? {
        name: input.name.trim(),
        taxCode: input.taxCode.trim(),
        email: input.email?.trim().toLowerCase() || null,
      }
    : null;

/**
 * PATCH: picking a supplier company drops the pending one; naming a pending one drops the
 * company. Both sent: the company wins.
 */
function supplierChanges(
  current: RecordEntity,
  changes: { supplierId?: string; pendingSupplier?: PendingSupplierDto },
): Record<string, unknown> {
  if (changes.supplierId !== undefined) return { pendingSupplier: null };
  if (changes.pendingSupplier !== undefined)
    return {
      supplierId: null,
      pendingSupplier: pendingSupplierOf(changes.pendingSupplier),
    };
  return {};
}

/** Percents are stored with a dot and two decimals ("8" → "8.00"). */
const money = (value: unknown) => {
  const [whole, fraction = ""] = String(value).replace(",", ".").split(".");
  return `${BigInt(whole)}.${fraction.padEnd(2, "0")}`;
};

const optionalMoney = (value: unknown) =>
  value === null || value === undefined || value === "" ? null : money(value);

/** A draft inside a transaction, moved to whole VND so the write stores it that way. */
function stored(rows: RecordEntity[], id: string) {
  const row = rows.find((item) => item.id === id);
  if (row) upgradeContractMoney(row);
  return row;
}

/**
 * Who approves a deviation from the playbook: the legal reviewer, or the controller who handles
 * exceptions (SoD-1); both on the buyer's side, members of the draft and not its drafter.
 */
const DEVIATION_APPROVERS: string[] = ["LEGAL_REVIEWER", "ADMIN_AUDITOR"];

/** A decision made on the unacceptable terms exactly as they stand now. */
function sameTerms(review: DeviationReview, warnings: TermWarning[]) {
  const now = unacceptable(warnings);
  return (
    now.length === review.terms.length &&
    now.every((warning) =>
      review.terms.some(
        (term) =>
          term.field === warning.field && term.actual === warning.actual,
      ),
    )
  );
}

@Injectable()
export class ContractsService {
  constructor(
    private readonly repo: Repository,
    private readonly base: BaseService,
    private readonly templates: TemplatesService,
  ) {}

  /** POST /contracts: a draft of the caller's company from an active template (BR-A05 checked). */
  async create(actor: Actor, input: CreateContractDto) {
    await this.templates.catalog.requireActiveType(
      input.type,
      "type",
      actor.organizationId,
    );
    const template = await this.templates.activeTemplate(
      actor,
      input.templateId,
    );
    if (!template) throw new ConflictException(CODES.TEMPLATE_UNAVAILABLE);
    if (template.version !== input.templateVersion)
      throw new ConflictException(CODES.VERSION_CONFLICT);

    const ruleSet = await this.templates.resolveRuleSet(
      actor.organizationId,
      template.id,
      input.type,
      input.ruleSetId,
    );
    if (!ruleSet) {
      if (input.ruleSetId !== undefined)
        throw unprocessable({ ruleSetId: "INVALID_OPTION" });
      throw new ConflictException(CODES.RULE_SET_UNAVAILABLE);
    }
    // The template fills what the caller left out; the caller may change any of it.
    const terms = {
      ruleSetId: ruleSet.id,
      ruleSetVersion: ruleSet.version,
      buyerName: organizationName(actor) ?? null,
      // A supplier with no account yet lends its name until a company is linked.
      supplierName:
        input.supplierName?.trim() ??
        (input.supplierId ? null : input.pendingSupplier?.name.trim()) ??
        null,
      reviewerId: input.reviewerId ?? null,
      approvalPolicy: input.approvalPolicy ?? template.approvalPolicy,
      graceDays: input.graceDays ?? template.graceDays,
      penaltyRatePct: input.penaltyRatePct ?? template.penaltyRatePct,
      maxPenaltyPct: input.maxPenaltyPct ?? template.maxPenaltyPct,
      // P2: left out together, the defaults are proposed; null states no payment terms.
      ...(input.paymentTermDays === undefined &&
      input.latePaymentRatePct === undefined
        ? {
            paymentTermDays: DEFAULT_PAYMENT_TERMS.paymentTermDays,
            latePaymentRatePct: DEFAULT_PAYMENT_TERMS.latePaymentRatePct,
          }
        : {
            paymentTermDays: input.paymentTermDays ?? null,
            latePaymentRatePct: input.latePaymentRatePct ?? null,
          }),
      documentBody: input.documentBody ?? template.documentBody ?? "",
      signers: input.signers,
      title: input.title.trim(),
      type: input.type,
      supplierId: input.supplierId ?? null,
      pendingSupplier: input.supplierId
        ? null
        : pendingSupplierOf(input.pendingSupplier),
      valueVnd: input.valueVnd,
      startDate: input.startDate,
      endDate: input.endDate,
    };
    // The company's tiers as they are now: later edits of them do not move this draft (SAP, Coupa
    // keep the approval rules a document started with).
    const approvalTiers = await this.templates.catalog.approvalTiers(
      actor.organizationId,
    );
    const problems = termProblems(actor, terms, approvalTiers);
    if (Object.keys(problems).length) throw unprocessable(problems);

    // The milestone template the drafter chose, else the template's, else the type's default.
    const workflow = await this.templates.catalog.workflowFor(
      input.type,
      input.workflowId,
      undefined,
      typeof template.workflowId === "string" ? template.workflowId : undefined,
      actor.organizationId,
    );

    const now = new Date().toISOString();
    const year = now.slice(0, 4);
    const created = await this.repo.transact(
      [CONTRACT_DRAFTS],
      (tables) => {
        const drafts = tables[CONTRACT_DRAFTS];
        // D5: a code per buyer company and year, NOVA-2026-0001 style (`<company>-<year>-<n>`).
        // The highest number so far plus one, so a removed draft never frees its code again.
        const prefix = `${actor.organizationId}-${year}-`;
        const next =
          Math.max(
            0,
            ...drafts
              .map((row) => String(row.code))
              .filter((code) => code.startsWith(prefix))
              .map((code) => Number(code.slice(prefix.length)) || 0),
          ) + 1;
        const code = `${prefix}${String(next).padStart(4, "0")}`;
        const record: RecordEntity = {
          id: code,
          code,
          version: 1,
          createdAt: now,
          updatedAt: now,
          organizationId: actor.organizationId,
          createdBy: actor.id,
          // APP is a managed origin (resources.json): the generic /resources CRUD may not edit or
          // delete the draft, so every change goes through the rules of this service.
          origin: "APP",
          state: "DRAFT",
          ...terms,
          legalProfile: legalProfileOf(terms.type).code,
          penaltyRatePct: money(terms.penaltyRatePct),
          maxPenaltyPct: money(terms.maxPenaltyPct),
          latePaymentRatePct: optionalMoney(terms.latePaymentRatePct),
          signers: (terms.signers ?? []).map((signer: SignerDto) => ({
            party: signer.party,
            userId: signer.userId.trim(),
          })),
          templateId: template.id,
          templateVersion: template.version,
          // The template as it is now: later edits of it do not change this draft.
          templateSnapshot: {
            id: template.id,
            version: template.version,
            name: template.name,
            contractType: terms.type,
            ruleSetId: ruleSet.id,
            ruleSetVersion: ruleSet.version,
            documentBody: template.documentBody ?? "",
            // Who signs and in which order: checked when the draft is sent for review.
            signerRoles: template.signerRoles,
          },
          workflowTemplate: workflow.id,
          approvalTiers,
          removedMilestones: [],
          milestones: cutMilestones(
            workflow.stages as Stage[],
            terms.valueVnd,
            terms.startDate,
            terms.endDate,
          ),
          members: [
            {
              userId: actor.id,
              party: "BUYER",
              role: actor.role,
              duties: [],
            },
          ] satisfies Member[],
          confirmations: [],
        };
        drafts.push(record);
        return record;
      },
      (record) => [
        this.base.auditRecord("CREATE", CONTRACT_DRAFTS, record.id, actor),
      ],
    );
    return this.view(created);
  }

  /**
   * Drafts written before money was whole VND move to it once, before the first request; the
   * collection is written only when a row changed.
   */
  async upgradeStoredMoney() {
    const stale = (await this.repo.list(CONTRACT_DRAFTS)).some((row) =>
      upgradeContractMoney(structuredClone(row)),
    );
    if (stale)
      await this.repo.mutate(CONTRACT_DRAFTS, (rows) => {
        rows.forEach(upgradeContractMoney);
      });
  }

  /** GET /contracts: the contracts the caller may see (BR-A01), filtered and paged. */
  /**
   * GET /contracts: the contracts the caller sees (BR-A01) through the shared list engine
   * (`runList`, as the CodeCash list): search, filters, sort, page, and the facets that count
   * the states, companies and types for the list's tiles, tabs and filters.
   */
  async list(actor: Actor, query: ListContractsDto) {
    let filters: Record<string, (string | number | boolean)[]> = {};
    if (query.filters) {
      try {
        filters = JSON.parse(query.filters) as typeof filters;
      } catch {
        throw new BadRequestException("INVALID_FILTER");
      }
    }
    if (query.status) filters = { ...filters, status: [query.status] };
    const rows = (await this.drafts())
      .filter((row) => canSee(actor, row))
      .map((row) => this.listRow(actor, row));
    try {
      const page = runList(
        rows,
        {
          page: query.page ?? 1,
          limit: query.limit ?? query.pageSize ?? 20,
          search: query.search?.trim() ?? "",
          filters,
          sortBy: query.sortBy,
          sortOrder: query.sortOrder,
        },
        CONTRACT_LIST,
      );
      // `pageSize` repeats `limit` for the callers written before the shared query.
      return { ...page, pageSize: page.limit };
    } catch (error) {
      if (error instanceof ListQueryError)
        throw new BadRequestException(error.message);
      throw error;
    }
  }

  /** One list row: the summary, the stored names and whose turn it is. */
  private listRow(actor: Actor, row: RecordEntity): ListRow {
    return {
      ...this.summary(row),
      buyerName: (row.buyerName as string | undefined) ?? null,
      supplierName: (row.supplierName as string | undefined) ?? null,
      approvalPolicy: row.approvalPolicy,
      yourTurn: yourTurn(actor, row),
    };
  }

  /** GET /contracts/{id}: 404 for anyone who may not see it (BR-A01). */
  async get(actor: Actor, id: string) {
    const row = await this.visible(actor, id);
    const ruleSet = await this.contractRuleSet(row);
    return {
      ...this.view({
        ...row,
        ruleSetId: ruleSet.id,
        ruleSetVersion: ruleSet.version,
      }),
      // The buyer's playbook, its approval and tiers are internal: only the buyer's people see them.
      ...(partyOf(actor, row) === "BUYER" && (await this.buyerView(row))),
    };
  }

  /** What only the buyer sees: the terms short of its playbook, their approval, its tiers. */
  private async buyerView(row: RecordEntity) {
    const warnings = await this.playbook(row);
    const reviews = (row.deviationReviews ?? []) as DeviationReview[];
    const latest = reviews.at(-1) ?? null;
    return {
      termWarnings: warnings,
      // A legal reviewer must approve the terms beyond the fallback before signature.
      deviationRequired: unacceptable(warnings).length > 0,
      // The latest decision; `current`: it was made on the terms as they stand now.
      deviationReview: latest && {
        ...latest,
        current: sameTerms(latest, warnings),
      },
      // Every decision, oldest first, for the contract's history.
      deviationReviews: reviews,
      approvalTiers: (row.approvalTiers ?? null) as ApprovalTier[] | null,
    };
  }

  /** The draft's terms against its buyer's playbook, as it is now (Ironclad re-checks live). */
  private async playbook(row: RecordEntity) {
    return termWarnings(
      row as Partial<Record<StandardField, string | number | null>>,
      await this.templates.catalog.termStandards(
        String(row.organizationId),
        String(row.type),
      ),
    );
  }

  /** The tiers the draft started with; a draft from before they were kept uses the company's. */
  private async tiersOf(row: RecordEntity): Promise<ApprovalTier[]> {
    return Array.isArray(row.approvalTiers)
      ? (row.approvalTiers as ApprovalTier[])
      : this.templates.catalog.approvalTiers(String(row.organizationId));
  }

  /**
   * POST /contracts/{id}/deviation-review: a legal reviewer (or the controller, who handles
   * exceptions under SoD-1) of the buyer approves the terms beyond the company's fallback, so the
   * draft may go to signature, or rejects them with a reason for the drafter (Ironclad: a playbook
   * deviation routes to legal). Not the draft's own drafter (segregation of duties); a term changed
   * afterwards needs a new decision. Every decision is kept for the contract's history.
   */
  async reviewDeviation(
    actor: Actor,
    id: string,
    input: { version: number; decision: "APPROVE" | "REJECT"; note?: string },
  ) {
    const current = await this.visible(actor, id);
    if (
      partyOf(actor, current) !== "BUYER" ||
      !DEVIATION_APPROVERS.includes(actor.role)
    )
      throw new ForbiddenException(CODES.FORBIDDEN);
    if (current.createdBy === actor.id)
      throw new ForbiddenException(CODES.DEVIATION_SELF_APPROVAL);
    if (!canTransition(String(current.state), "SEND_TO_SIGN"))
      throw new ConflictException(CODES.INVALID_TRANSITION);
    if (current.version !== input.version)
      throw new ConflictException(CODES.VERSION_CONFLICT);
    const note = input.note?.trim() || null;
    if (input.decision === "REJECT" && !note)
      throw unprocessable({ note: CODES.REASON_REQUIRED });
    const terms = unacceptable(await this.playbook(current)).map(
      ({ field, actual }) => ({ field, actual }),
    );
    if (!terms.length) throw new ConflictException(CODES.NO_DEVIATION);
    const review: DeviationReview = {
      decision: input.decision === "APPROVE" ? "APPROVED" : "REJECTED",
      userId: actor.id,
      name: actor.displayName,
      role: actor.role,
      at: new Date().toISOString(),
      note,
      terms,
    };
    await this.repo.transact(
      [CONTRACT_DRAFTS],
      (tables) => {
        const row = stored(tables[CONTRACT_DRAFTS], id);
        if (!row || row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, {
          deviationReviews: [
            ...((row.deviationReviews ?? []) as DeviationReview[]),
            review,
          ],
          version: row.version + 1,
          updatedAt: review.at,
        });
        return row;
      },
      (row) => [
        this.base.auditRecord(
          `${review.decision === "APPROVED" ? "APPROVE" : "REJECT"}_DEVIATION`,
          CONTRACT_DRAFTS,
          row.id,
          actor,
        ),
      ],
    );
    return this.get(actor, id);
  }

  /**
   * PATCH /contracts/{id}: the buyer edits the terms while they are open. The version must be the
   * one read; an accepted edit raises it and voids the confirmations given so far (BR-A08). A new
   * type, period or value cuts the milestones again from the workflow.
   */
  async update(actor: Actor, id: string, input: UpdateContractDto) {
    const current = await this.editable(actor, id, input.version);

    // Only the fields the caller sent: the DTO instance also carries the ones left out, as
    // undefined, which must not erase the stored terms. An explicit null still clears a field.
    // The template is not a term: it is copied below, only when another one is chosen.
    const {
      version: _read,
      templateId: pickedTemplate,
      templateVersion: pickedVersion,
      workflowId: pickedWorkflow,
      ...sent
    } = input;
    const changes = Object.fromEntries(
      Object.entries(sent).filter(([, value]) => value !== undefined),
    ) as Omit<
      UpdateContractDto,
      "version" | "templateId" | "templateVersion" | "workflowId"
    >;
    const typeChanged =
      changes.type !== undefined && changes.type !== current.type;
    if (typeChanged)
      await this.templates.catalog.requireActiveType(
        changes.type!,
        "type",
        String(current.organizationId),
      );
    const supplier = supplierChanges(current, changes);
    const terms: Record<string, unknown> = {
      ...current,
      ...changes,
      ...supplier,
    };
    // Another template: checked like a new draft's (active, the version read), copied again below.
    const switching =
      pickedTemplate !== undefined && pickedTemplate !== current.templateId;
    const template = switching
      ? await this.templates.activeTemplate(actor, pickedTemplate)
      : undefined;
    if (switching && !template)
      throw new ConflictException(CODES.TEMPLATE_UNAVAILABLE);
    if (
      template &&
      pickedVersion !== undefined &&
      template.version !== pickedVersion
    )
      throw new ConflictException(CODES.VERSION_CONFLICT);
    const ruleSet =
      template ||
      changes.ruleSetId !== undefined ||
      (changes.type !== undefined && changes.type !== current.type)
        ? await this.templates.resolveRuleSet(
            String(current.organizationId),
            String(template?.id ?? current.templateId),
            String(terms.type),
            changes.ruleSetId,
          )
        : await this.contractRuleSet(current);
    if (!ruleSet) throw unprocessable({ ruleSetId: "INVALID_OPTION" });
    const problems = termProblems(actor, terms, await this.tiersOf(current));
    if (Object.keys(problems).length) throw unprocessable(problems);

    const recut =
      changes.type !== undefined ||
      pickedWorkflow !== undefined ||
      changes.startDate !== undefined ||
      changes.endDate !== undefined ||
      changes.valueVnd !== undefined;
    // Cut again from the template asked for; a new type starts from its default, otherwise the
    // draft keeps the template it was cut from (even if retired since).
    const workflow = recut
      ? await this.templates.catalog.workflowFor(
          String(terms.type),
          pickedWorkflow ??
            (typeChanged || !current.workflowTemplate
              ? undefined
              : String(current.workflowTemplate)),
          current.workflowTemplate
            ? String(current.workflowTemplate)
            : undefined,
          undefined,
          String(current.organizationId),
        )
      : undefined;

    const updated = await this.repo.transact(
      [CONTRACT_DRAFTS],
      (tables) => {
        const row = stored(tables[CONTRACT_DRAFTS], id);
        // Checked again inside the transaction: another edit may have landed meanwhile.
        if (!row || row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, changes, supplier, {
          ruleSetId: ruleSet.id,
          ruleSetVersion: ruleSet.version,
          ...(changes.supplierName !== undefined
            ? { supplierName: changes.supplierName.trim() }
            : changes.pendingSupplier !== undefined && !changes.supplierId
              ? { supplierName: changes.pendingSupplier.name.trim() }
              : changes.supplierId !== undefined &&
                  changes.supplierId !== current.supplierId
                ? { supplierName: null }
                : {}),
          title: String(terms.title).trim(),
          penaltyRatePct: money(terms.penaltyRatePct),
          maxPenaltyPct: money(terms.maxPenaltyPct),
          latePaymentRatePct: optionalMoney(terms.latePaymentRatePct),
          ...(changes.signers && {
            signers: changes.signers.map((signer) => ({
              party: signer.party,
              userId: signer.userId.trim(),
            })),
          }),
          legalProfile: legalProfileOf(String(terms.type)).code,
          ...(template &&
            switchedTemplate(row, template, terms, ruleSet, changes)),
          ...(workflow && {
            workflowTemplate: workflow.id,
            // Cut again from the workflow: nothing differs from it any more.
            removedMilestones: [],
            milestones: cutMilestones(
              workflow.stages as Stage[],
              String(terms.valueVnd),
              String(terms.startDate),
              String(terms.endDate),
            ),
            members: withoutStaleDuties(
              (row.members ?? []) as Member[],
              (workflow.stages as Stage[]).map((stage) => stage.sequence),
            ),
          }),
          confirmations: [],
          version: row.version + 1,
          updatedAt: new Date().toISOString(),
        });
        return row;
      },
      (row) => [
        this.base.auditRecord("UPDATE", CONTRACT_DRAFTS, row.id, actor),
      ],
    );
    return this.view(updated);
  }

  /**
   * PUT /contracts/{id}/milestones: the buyer corrects the milestones cut from the workflow
   * (BR-A03 split, BR-A04 dates). Amounts are recomputed; the version rises and the
   * confirmations are voided (BR-A08), as for any edit of the terms.
   */
  async updateMilestones(actor: Actor, id: string, input: UpdateMilestonesDto) {
    const current = await this.editable(actor, id, input.version);
    const milestones = (current.milestones ?? []) as Milestone[];
    const problems = milestoneProblems(milestones, input.milestones, {
      startDate: String(current.startDate),
      endDate: String(current.endDate),
    });
    // A new milestone is of an active type of the contract's rule set: decision scores only those.
    const ruleSetId = String(
      current.ruleSetId ??
        (current.templateSnapshot as { ruleSetId?: string })?.ruleSetId,
    );
    const types = await this.templates.catalog.milestoneTypes(
      ruleSetId,
      false,
      String(current.organizationId),
    );
    const defaults = (type: string) => {
      const row = types.find((item) => item.type === type);
      return row
        ? {
            type,
            name: String(row.name),
            eventTypes: row.eventTypes as string[],
            latePenalty: row.latePenalty !== false,
          }
        : undefined;
    };
    for (const [index, edit] of input.milestones.entries())
      if (edit.type !== undefined && !defaults(edit.type))
        problems[`milestones.${index}.type`] = "MILESTONE_TYPE_NOT_IN_RULE_SET";
    // Documents from the catalogue; one retired since may stay on the milestone asking for it.
    for (const [index, edit] of input.milestones.entries()) {
      if (!edit.eventTypes) continue;
      const kept =
        (edit.type === undefined &&
          milestones.find((m) => m.sequence === edit.sequence)?.eventTypes) ||
        [];
      Object.assign(
        problems,
        await this.templates.catalog.eventProblems(
          edit.eventTypes,
          `milestones.${index}.eventTypes`,
          kept,
        ),
      );
    }
    if (Object.keys(problems).length) throw unprocessable(problems);

    const updated = await this.repo.transact(
      [CONTRACT_DRAFTS],
      (tables) => {
        const row = stored(tables[CONTRACT_DRAFTS], id);
        if (!row || row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        const applied = applyMilestoneEdits(
          milestones,
          input.milestones,
          String(row.valueVnd),
          defaults,
        );
        Object.assign(row, {
          milestones: applied.milestones,
          // Duties follow their milestone to its new number; those of a removed one go.
          members: renumberDuties(
            (row.members ?? []) as Member[],
            applied.renumbered,
          ),
          removedMilestones: [
            ...((row.removedMilestones ?? []) as RemovedMilestone[]),
            ...applied.removed,
          ],
          confirmations: [],
          version: row.version + 1,
          updatedAt: new Date().toISOString(),
        });
        return row;
      },
      (row) => [
        this.base.auditRecord("UPDATE", CONTRACT_DRAFTS, row.id, actor),
      ],
    );
    return this.view(updated);
  }

  /**
   * PUT /contracts/{id}/members: the buyer sets who takes part and their duty on each milestone.
   * Every milestone needs an executor (BR-A06), nobody approves what they carry out (BR-A07).
   * Supplier members see the contract once it is sent for review (BR-A01).
   */
  async updateMembers(actor: Actor, id: string, input: UpdateMembersDto) {
    const current = await this.editable(actor, id, input.version);
    const milestones = (current.milestones ?? []) as Milestone[];
    const members: Member[] = input.members.map((member) => ({
      userId: member.userId.trim(),
      party: member.party,
      ...(member.role && { role: member.role }),
      duties: member.duties.map((duty) => ({
        sequence: duty.sequence,
        duty: duty.duty,
      })),
      eventTypes: member.eventTypes ?? [],
    }));
    const problems = {
      ...memberProblems(
        members,
        milestones.map((milestone) => milestone.sequence),
        actor.id,
      ),
      ...executorProblems(
        members,
        milestones,
        await this.templates.catalog.sideOf(),
      ),
      ...sodProblems(members),
    };
    if (Object.keys(problems).length) throw unprocessable(problems);

    const updated = await this.repo.transact(
      [CONTRACT_DRAFTS],
      (tables) => {
        const row = stored(tables[CONTRACT_DRAFTS], id);
        if (!row || row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, {
          members,
          confirmations: [],
          version: row.version + 1,
          updatedAt: new Date().toISOString(),
        });
        return row;
      },
      (row) => [
        this.base.auditRecord("UPDATE", CONTRACT_DRAFTS, row.id, actor),
      ],
    );
    return this.view(updated);
  }

  /**
   * POST /contracts/{id}/transitions: one step of the state machine (BR-A02). The caller must see
   * the contract (404), be of the party the action belongs to (403), take an action open from the
   * state (409 INVALID_TRANSITION) and act on the version they read (409 VERSION_CONFLICT). A
   * transition changes the state, not the terms, so the version stays.
   */
  async transition(actor: Actor, id: string, input: TransitionDto) {
    const current = await this.visible(actor, id);
    this.authorize(actor, current, input.action);
    return this.applyTransition(actor, id, input, current);
  }

  /** The internal signing routes deliberately expose only state and version. */
  async signingContract(id: string) {
    const row = await this.signingRow(id);
    return { id: row.id, state: row.state, version: row.version };
  }

  async signingTransition(
    id: string,
    input: { action: string; version: number },
  ) {
    if (input.action !== "ACTIVATE" && input.action !== "UNLOCK")
      throw new ForbiddenException("SIGNING_ACTION_FORBIDDEN");
    const current = await this.signingRow(id);
    const actor: Actor = {
      id: "service:signing",
      email: "",
      displayName: "signing",
      role: "SYSTEM_ADMIN",
      organizationId: String(current.organizationId),
      roleChipOrganization: "",
      partyId: null,
      title: "",
      permissions: [],
    };
    const updated = await this.applyTransition(
      actor,
      id,
      {
        action: input.action,
        version: input.version,
      },
      current,
    );
    return { id: updated.id, state: updated.state, version: updated.version };
  }

  private async signingRow(id: string) {
    const row = (await this.drafts()).find((item) => item.id === id);
    if (!row) throw new NotFoundException(CODES.NOT_FOUND);
    return row;
  }

  private async applyTransition(
    actor: Actor,
    id: string,
    input: TransitionDto,
    current: RecordEntity,
  ) {
    if (!canTransition(String(current.state), input.action))
      throw new ConflictException(CODES.INVALID_TRANSITION);
    if (current.version !== input.version)
      throw new ConflictException(staleCode(input.action));
    const changes = this.transitionChanges(
      actor,
      current,
      input,
      await this.templates.catalog.sideOf(),
      await this.tiersOf(current),
      input.action === "SEND_TO_SIGN" &&
        !approvalCovers(
          ((current.deviationReviews ?? []) as DeviationReview[]).at(-1),
          await this.playbook(current),
        ),
    );

    // The outbox is written in the same transaction: the event exists if and only if the step does.
    const updated = await this.repo.transact(
      [CONTRACT_DRAFTS, OUTBOX],
      (tables) => {
        const row = stored(tables[CONTRACT_DRAFTS], id);
        // Another step or edit may have landed since the checks above.
        if (!row || row.state !== current.state)
          throw new ConflictException(CODES.INVALID_TRANSITION);
        if (row.version !== input.version)
          throw new ConflictException(staleCode(input.action));
        Object.assign(row, changes(row), {
          updatedAt: new Date().toISOString(),
        });
        for (const event of transitionEvents(row, String(current.state), actor))
          enqueue(tables, event);
        return row;
      },
      (row) => [
        this.base.auditRecord(input.action, CONTRACT_DRAFTS, row.id, actor),
      ],
    );
    return this.view(updated);
  }

  /**
   * GET /contracts/{id}/package: the contract's part of the signed package (`toPackageTerms`) for
   * signing (TV3), from AGREED on; earlier the terms may still change (409 CONTRACT_NOT_AGREED).
   */
  async packageTerms(actor: Actor, id: string) {
    const row = await this.visible(actor, id);
    if (!PACKAGE_STATES.has(String(row.state)))
      throw new ConflictException(CODES.NOT_AGREED);
    const ruleSet = await this.contractRuleSet(row);
    const side = partyOf(actor, row);
    return toPackageTerms({
      ...row,
      ruleSetId: ruleSet.id,
      ruleSetVersion: ruleSet.version,
      buyerName:
        row.buyerName ||
        (side === "BUYER" ? organizationName(actor) : undefined),
      supplierName:
        row.supplierName ||
        (side === "SUPPLIER" ? organizationName(actor) : undefined),
    });
  }

  /** Older contracts use their frozen template release first, then their visible type template. */
  private async contractRuleSet(row: RecordEntity) {
    const frozen = configuredRuleSet(row);
    if (frozen) return frozen;
    const snapshot = row.templateSnapshot as
      Record<string, unknown> | undefined;
    const template = configuredRuleSet(snapshot);
    if (
      template &&
      (snapshot?.contractType === undefined ||
        snapshot.contractType === row.type) &&
      (row.ruleSetId === undefined || row.ruleSetId === template.id)
    )
      return template;
    const inferred = await this.templates.resolveRuleSet(
      String(row.organizationId),
      String(row.templateId),
      String(row.type),
      row.ruleSetId as string | undefined,
    );
    if (!inferred) throw new ConflictException(CODES.RULE_SET_UNAVAILABLE);
    return inferred;
  }

  /** GET /contracts/{id}/comments: the thread, oldest first, for whoever sees the contract. */
  async comments(actor: Actor, id: string) {
    await this.visible(actor, id);
    return (await this.repo.list(COMMENTS))
      .filter((row) => row.contractId === id)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map((row) => this.commentView(row));
  }

  /**
   * POST /contracts/{id}/comments: a member adds to the thread while the terms are discussed
   * (409 CONTRACT_LOCKED from AGREED on, or once cancelled). Comments are never edited or removed.
   */
  async comment(actor: Actor, id: string, input: CommentDto) {
    const contract = await this.visible(actor, id);
    if (!COMMENTABLE.has(String(contract.state)))
      throw new ConflictException(CODES.LOCKED);
    const party = partyOf(actor, contract);
    if (!party) throw new ForbiddenException(CODES.FORBIDDEN);

    const now = new Date().toISOString();
    const record: RecordEntity = {
      id: randomUUID(),
      version: 1,
      createdAt: now,
      updatedAt: now,
      organizationId: actor.organizationId,
      contractId: id,
      userId: actor.id,
      party,
      text: input.text.trim(),
    };
    await this.repo.transact(
      [COMMENTS],
      (tables) => {
        tables[COMMENTS].push(record);
        return record;
      },
      () => [this.base.auditRecord("CREATE", COMMENTS, record.id, actor)],
    );
    return this.commentView(record);
  }

  private commentView(row: RecordEntity) {
    return {
      id: row.id,
      contractId: row.contractId,
      userId: row.userId,
      party: row.party,
      text: row.text,
      createdAt: row.createdAt,
    };
  }

  /** 403 unless the caller is of the party the action belongs to (`TRANSITIONS[action].by`). */
  private authorize(actor: Actor, row: RecordEntity, action: Action) {
    const party = partyOf(actor, row);
    const by = TRANSITIONS[action].by;
    const allowed =
      by === "BUYER"
        ? party === "BUYER" && can(actor.role, "contracts:draft-write")
        : by === "SUPPLIER"
          ? party === "SUPPLIER"
          : by === "MEMBER"
            ? party !== undefined
            : // SIGNING: the signing service forwards the token of a member who signs or runs
              // the signing session (signing:sign, signing:cancel of permissions.json).
              party !== undefined &&
              (can(actor.role, "signing:sign") ||
                can(actor.role, "signing:cancel"));
    if (!allowed) throw new ForbiddenException(CODES.FORBIDDEN);
  }

  /**
   * What an action writes, checked before the transaction and applied to the row inside it.
   * Throws 422 when the contract is not ready for the step.
   */
  private transitionChanges(
    actor: Actor,
    current: RecordEntity,
    input: TransitionDto,
    sideOf: SideOf,
    approvalTiers: ApprovalTier[],
    /** Terms beyond the company's fallback that no legal reviewer approved. */
    deviationUnapproved = false,
  ): (row: RecordEntity) => Record<string, unknown> {
    const reason = input.reason?.trim() || null;
    switch (input.action) {
      case "SEND_TO_SIGN":
      case "SUBMIT_REVIEW": {
        const problems = reviewProblems(
          {
            startDate: String(current.startDate),
            endDate: String(current.endDate),
            milestones: (current.milestones ?? []) as Milestone[],
            members: (current.members ?? []) as Member[],
            signers: (current.signers ?? []) as Signer[],
            signerRoles: (current.templateSnapshot as { signerRoles?: string })
              ?.signerRoles,
            approvalPolicy: String(current.approvalPolicy),
            valueVnd: String(current.valueVnd),
            approvalTiers,
          },
          sideOf,
        );
        // The supplier must have an account to review or sign; its name alone is not enough.
        if (!current.supplierId)
          problems.supplierId = CODES.SUPPLIER_NOT_REGISTERED;
        // Straight to signing there is no CONFIRM to record the parties' names, which the
        // package needs: the buyer's comes from the caller's token, the supplier's from the terms.
        const buyerName =
          (current.buyerName as string | undefined)?.trim() ||
          organizationName(actor);
        if (input.action === "SEND_TO_SIGN") {
          if (!(current.supplierName as string | undefined)?.trim())
            problems.supplierName = "REQUIRED";
          if (!buyerName) problems.buyerName = "REQUIRED";
          if (deviationUnapproved)
            problems.deviationApproval = CODES.DEVIATION_APPROVAL_REQUIRED;
        }
        if (Object.keys(problems).length) throw unprocessable(problems);
        // The supplier's members see the contract from now on (BR-A01); a new round of review
        // starts with no confirmation. Sent to signing, it is ready for a session at once.
        return () => ({
          ...(input.action === "SEND_TO_SIGN" && !current.buyerName
            ? { buyerName }
            : {}),
          state: TRANSITIONS[input.action].to,
          sentForReview: true,
          confirmations: [],
        });
      }
      case "REQUEST_CHANGES": {
        if (!reason) throw unprocessable({ reason: CODES.REASON_REQUIRED });
        // The buyer edits again; the confirmations of this round are void.
        return () => ({
          state: TRANSITIONS.REQUEST_CHANGES.to,
          changeRequest: {
            userId: actor.id,
            reason,
            requestedAt: new Date().toISOString(),
          },
          confirmations: [],
        });
      }
      case "CONFIRM": {
        const party = partyOf(actor, current)!;
        // BR-A08: one confirmation per party, of this version; both parties → AGREED.
        return (row) => {
          const confirmations = [
            ...((row.confirmations ?? []) as Confirmation[]).filter(
              (item) => item.party !== party,
            ),
            {
              party,
              organizationId: actor.organizationId,
              userId: actor.id,
              contractVersion: row.version,
              confirmedAt: new Date().toISOString(),
            },
          ];
          const both = new Set(confirmations.map((item) => item.party)).size;
          const name = organizationName(actor);
          const nameField = party === "BUYER" ? "buyerName" : "supplierName";
          return {
            confirmations,
            ...(!row[nameField] && name ? { [nameField]: name } : {}),
            ...(both === 2 && { state: TRANSITIONS.CONFIRM.to }),
          };
        };
      }
      case "REOPEN":
        // Hidden from the supplier again until it is sent anew (BR-A01).
        return () => ({
          state: TRANSITIONS.REOPEN.to,
          sentForReview: false,
          confirmations: [],
        });
      case "CANCEL":
        return () => ({ state: TRANSITIONS.CANCEL.to, cancelReason: reason });
      // Signing (TV3): a session opens (terms frozen), is abandoned (compensation) or completes.
      case "LOCK":
      case "UNLOCK":
        return () => ({ state: TRANSITIONS[input.action].to });
      case "ACTIVATE":
        return () => ({
          state: TRANSITIONS.ACTIVATE.to,
          activatedAt: new Date().toISOString(),
        });
    }
  }

  /**
   * A draft the caller may edit now: visible to them (else 404, BR-A01), of their company (the
   * supplier never edits the terms, 404 too), still open (409 CONTRACT_LOCKED) and at the version
   * they read (409 VERSION_CONFLICT).
   */
  private async editable(actor: Actor, id: string, version: number) {
    const current = await this.visible(actor, id);
    if (current.organizationId !== actor.organizationId)
      throw new NotFoundException(CODES.NOT_FOUND);
    if (!EDITABLE.has(String(current.state)))
      throw new ConflictException(CODES.LOCKED);
    if (current.version !== version)
      throw new ConflictException(CODES.VERSION_CONFLICT);
    return current;
  }

  /** Every draft, in whole VND even when one was written in millions after startup. */
  private async drafts() {
    const rows = await this.repo.list(CONTRACT_DRAFTS);
    rows.forEach(upgradeContractMoney);
    return rows;
  }

  private async visible(actor: Actor, id: string) {
    const row = (await this.drafts()).find((item) => item.id === id);
    if (!row || !canSee(actor, row))
      throw new NotFoundException(CODES.NOT_FOUND);
    return row;
  }

  private summary(row: RecordEntity) {
    return {
      id: row.id,
      code: row.code,
      title: row.title,
      state: row.state,
      type: row.type,
      organizationId: row.organizationId,
      supplierId: row.supplierId ?? null,
      pendingSupplier: row.pendingSupplier ?? null,
      valueVnd: row.valueVnd,
      startDate: row.startDate,
      endDate: row.endDate,
      version: row.version,
      updatedAt: row.updatedAt,
    };
  }

  /** The contract as openapi.yaml `Contract` describes it. */
  private view(row: RecordEntity) {
    return {
      ...this.summary(row),
      ruleSetId: row.ruleSetId,
      ruleSetVersion: row.ruleSetVersion,
      buyerName: row.buyerName ?? null,
      supplierName: row.supplierName ?? null,
      packageMetadata: {
        paymentTermDays: row.paymentTermDays ?? null,
        latePaymentRatePct: row.latePaymentRatePct ?? null,
        milestones: ((row.milestones ?? []) as Milestone[]).map(
          (milestone) => ({
            sequence: milestone.sequence,
            name: milestone.name,
          }),
        ),
      },
      templateId: row.templateId,
      templateVersion: row.templateVersion,
      templateSnapshot: row.templateSnapshot,
      workflowTemplate: row.workflowTemplate,
      // Milestones of the workflow the drafter removed; added ones are `source: "ADDED"`.
      removedMilestones: row.removedMilestones ?? [],
      reviewerId: row.reviewerId,
      approvalPolicy: row.approvalPolicy,
      legalProfile: row.legalProfile ?? legalProfileOf(String(row.type)).code,
      graceDays: row.graceDays,
      penaltyRatePct: row.penaltyRatePct,
      maxPenaltyPct: row.maxPenaltyPct,
      paymentTermDays: row.paymentTermDays ?? null,
      latePaymentRatePct: row.latePaymentRatePct ?? null,
      documentBody: row.documentBody,
      // The contract file and appendices stored by signing; signing signs `documentId`.
      document: row.document ?? null,
      documentId: (row.document as { id?: string } | null)?.id ?? null,
      appendices: row.appendices ?? [],
      signers: row.signers ?? [],
      milestones: row.milestones ?? [],
      members: row.members ?? [],
      confirmations: row.confirmations ?? [],
      changeRequest: row.changeRequest ?? null,
      cancelReason: row.cancelReason ?? null,
      activatedAt: row.activatedAt ?? null,
      createdAt: row.createdAt,
    };
  }
}

/**
 * The fields a draft takes from a newly chosen template: the copy of the template, its text when
 * the drafter had not written their own, and no signers when the signing order changed (the
 * drafter picks them again in step 3; the members stay).
 */
function switchedTemplate(
  row: RecordEntity,
  template: RecordEntity,
  terms: Record<string, unknown>,
  ruleSet: { id: string; version: string },
  changes: { documentBody?: string; signers?: unknown },
) {
  const before = row.templateSnapshot as
    { documentBody?: string; signerRoles?: string } | undefined;
  const ownText =
    typeof row.documentBody === "string" &&
    row.documentBody !== "" &&
    row.documentBody !== (before?.documentBody ?? "");
  const sameOrder = before?.signerRoles === template.signerRoles;
  return {
    templateId: template.id,
    templateVersion: template.version,
    templateSnapshot: {
      id: template.id,
      version: template.version,
      name: template.name,
      contractType: terms.type,
      ruleSetId: ruleSet.id,
      ruleSetVersion: ruleSet.version,
      documentBody: template.documentBody ?? "",
      signerRoles: template.signerRoles,
    },
    ...(changes.documentBody === undefined && !ownText
      ? { documentBody: template.documentBody ?? "" }
      : {}),
    ...(changes.signers === undefined && !sameOrder ? { signers: [] } : {}),
  };
}
