import { draftProblems, type Actor, type RecordEntity } from "@sc/nest-common";
import { type Member } from "./members";
import {
  approvalPolicyProblems,
  type ApprovalTier,
  penaltyCapProblems,
} from "./legal";
import { type PendingSupplierDto } from "./dto";
import {
  unacceptable,
  type DeviationReview,
  type TermWarning,
} from "./standards";
import { CODES } from "./errors";
import { upgradeContractMoney } from "./money";

/**
 * The rules a contract draft is checked against on every write, as pure functions of the draft
 * (no storage, no caller beyond the actor's company): terms and signers, duties after milestones
 * are cut again, the supplier fields, percents as stored, and the fields a new template brings.
 * Kept apart from ContractsService so they are read, and tested, on their own.
 */
/** At most four people sign a contract (BR-A07). */
const MAX_SIGNERS = 4;

export type Signer = { party: "BUYER" | "SUPPLIER"; userId: string };

/**
 * Signers of a draft: at most four, both parties when there is more than one, each person once. A
 * draft may have none yet; sending it for review (task 7) requires at least one.
 */
export function signerProblems(
  signers: Signer[] | undefined,
): Record<string, string> {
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
export function termProblems(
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
export const renumberDuties = (
  members: Member[],
  renumbered: Map<number, number>,
) =>
  members.map((member) => ({
    ...member,
    duties: member.duties
      .filter((duty) => renumbered.has(duty.sequence))
      .map((duty) => ({
        ...duty,
        sequence: renumbered.get(duty.sequence)!,
      })),
  }));

export const withoutStaleDuties = (members: Member[], sequences: number[]) =>
  members.map((member) => ({
    ...member,
    duties: member.duties.filter((duty) => sequences.includes(duty.sequence)),
  }));

/** A supplier with no account yet, trimmed. */
export interface PendingSupplier {
  name: string;
  taxCode: string;
}
export const pendingSupplierOf = (
  input: PendingSupplierDto | undefined,
): PendingSupplier | null =>
  input
    ? {
        name: input.name.trim(),
        taxCode: input.taxCode.trim(),
      }
    : null;

/**
 * PATCH: picking a supplier company drops the pending one; naming a pending one drops the
 * company. Both sent: the company wins.
 */
export function supplierChanges(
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
export const money = (value: unknown) => {
  const [whole, fraction = ""] = String(value).replace(",", ".").split(".");
  return `${BigInt(whole)}.${fraction.padEnd(2, "0")}`;
};

export const optionalMoney = (value: unknown) =>
  value === null || value === undefined || value === "" ? null : money(value);

/** A draft inside a transaction, moved to whole VND so the write stores it that way. */
export function stored(rows: RecordEntity[], id: string) {
  const row = rows.find((item) => item.id === id);
  if (row) upgradeContractMoney(row);
  return row;
}

/** A decision made on the unacceptable terms exactly as they stand now. */
export function sameTerms(review: DeviationReview, warnings: TermWarning[]) {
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

/**
 * The fields a draft takes from a newly chosen template: the copy of the template, its text when
 * the drafter had not written their own, and no signers when the signing order changed (the
 * drafter picks them again in step 3; the members stay).
 */
export function switchedTemplate(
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
