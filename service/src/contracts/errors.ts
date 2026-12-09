import { UnprocessableEntityException } from "@nestjs/common";
import type { FieldIssue } from "@sc/nest-common";

/**
 * Business error codes of contract, as in openapi.yaml (PHAN_TICH_THIET_KE.md §4); changing a code
 * here changes it everywhere in the service.
 */
export const CODES = {
  /** BR-A05: the penalty cap above the legal cap of the contract type. */
  PENALTY_CAP: "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT",
  TEMPLATE_UNAVAILABLE: "CONTRACT_TEMPLATE_UNAVAILABLE",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  /** The platform's default settings cannot go back to a default: they are it. */
  SETTINGS_IS_DEFAULT: "SETTINGS_IS_DEFAULT",
  /** Document types are the platform's: execution and decision must handle each one. */
  EVIDENCE_TYPES_PLATFORM_ONLY: "EVIDENCE_TYPES_PLATFORM_ONLY",
  LOCKED: "CONTRACT_LOCKED",
  NOT_FOUND: "RECORD_NOT_FOUND",
  SIGNER_COUNT: "SIGNER_COUNT",
  SIGNERS_BOTH_SIDES: "SIGNERS_BOTH_SIDES",
  INVALID_SIGNER: "INVALID_SIGNER",
  INVALID_SUPPLIER: "INVALID_SUPPLIER",
  /** Sent to the supplier while it has no account yet (`pendingSupplier`, no `supplierId`). */
  SUPPLIER_NOT_REGISTERED: "SUPPLIER_NOT_REGISTERED",
  WORKFLOW_UNAVAILABLE: "WORKFLOW_UNAVAILABLE",
  /** BR-A02: the action is not open from the contract's state. */
  INVALID_TRANSITION: "INVALID_TRANSITION",
  /** SEND_TO_SIGN with terms beyond the company's fallback and no legal reviewer's approval. */
  DEVIATION_APPROVAL_REQUIRED: "DEVIATION_APPROVAL_REQUIRED",
  /** Nothing to approve: no term is beyond the company's fallback. */
  NO_DEVIATION: "NO_DEVIATION",
  /** The drafter of a contract may not approve its own deviations (segregation of duties). */
  DEVIATION_SELF_APPROVAL: "DEVIATION_SELF_APPROVAL",
  /** The caller's party or role may not take the action (same code as the chassis' guard). */
  FORBIDDEN: "PERMISSION_DENIED",
  /** REQUEST_CHANGES without saying what to change. */
  REASON_REQUIRED: "REASON_REQUIRED",
  /** BR-A08: CONFIRM of a version the terms have moved past; read the contract again. */
  CONFIRMATION_RESET: "CONFIRMATION_RESET",
  /** The package of terms asked for before both parties agreed. */
  NOT_AGREED: "CONTRACT_NOT_AGREED",
  /** The signers differ from the template's signing order (count, party or role of a turn). */
  SIGNER_ORDER_MISMATCH: "SIGNER_ORDER_MISMATCH",
  /** No buyer member holds a role the approval policy needs to approve the milestones. */
  APPROVAL_ROLE_MISSING: "APPROVAL_ROLE_MISSING",
  /** BR-A07: the only people approving a milestone by role also carry it out. */
  SELF_APPROVAL: "SELF_APPROVAL",
  /**
   * A milestone's documents of a party carried out by nobody holding the role that may submit
   * them at execution (the buyer's by LEGAL_REVIEWER, the supplier's by SUPPLIER): it would wait on
   * evidence nobody can send.
   */
  EVIDENCE_ROLE_MISSING: "EVIDENCE_ROLE_MISSING",
  /** No buyer member is a FINANCE_APPROVER: an eligible milestone could never be ordered paid. */
  PAYER_MISSING: "PAYER_MISSING",
  /** Above 1 billion VND a contract is paid with two approvers (legal.ts). */
  APPROVAL_POLICY_TOO_WEAK: "APPROVAL_POLICY_TOO_WEAK",
  /** POST /templates with a code another template already has. */
  TEMPLATE_CODE_TAKEN: "TEMPLATE_CODE_TAKEN",
  /** Hiding a template that is not a shared one: the company retires its own instead. */
  TEMPLATE_NOT_SHARED: "TEMPLATE_NOT_SHARED",
  RULE_SET_UNAVAILABLE: "RULE_SET_UNAVAILABLE",
  PARTY_NAME_UNAVAILABLE: "PARTY_NAME_UNAVAILABLE",
} as const;

/**
 * 422 with every field problem; `code` is the most important one (the legal cap first, since it
 * is the rule a reader looks for), the rest are listed in `errors`.
 */
export function unprocessable(problems: Record<string, string>) {
  const errors: FieldIssue[] = Object.entries(problems).map(
    ([field, code]) => ({ field, code }),
  );
  // The legal cap first; then a supplier with no account, which no edit of the draft fixes.
  const first =
    errors.find((issue) => issue.code === CODES.PENALTY_CAP) ??
    errors.find((issue) => issue.code === CODES.SUPPLIER_NOT_REGISTERED) ??
    errors[0];
  return new UnprocessableEntityException({ message: first.code, errors });
}
