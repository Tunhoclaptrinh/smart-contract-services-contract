import { UnprocessableEntityException } from "@nestjs/common";
import type { FieldIssue } from "@sc/nest-common";

/**
 * Business error codes of contract, as in openapi.yaml (PHAN_TICH_THIET_KE.md §4). Which set to
 * keep (these or the CodeCash ones the web and the chassis still use) waits for the lead; changing
 * a code here changes it everywhere in the service.
 */
export const CODES = {
  /** BR-A05. CodeCash and the chassis' draftProblems say PENALTY_OVER_LEGAL_CAP. */
  PENALTY_CAP: "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT",
  TEMPLATE_UNAVAILABLE: "CONTRACT_TEMPLATE_UNAVAILABLE",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  LOCKED: "CONTRACT_LOCKED",
  NOT_FOUND: "RECORD_NOT_FOUND",
  SIGNER_COUNT: "SIGNER_COUNT",
  SIGNERS_BOTH_SIDES: "SIGNERS_BOTH_SIDES",
  INVALID_SIGNER: "INVALID_SIGNER",
  INVALID_SUPPLIER: "INVALID_SUPPLIER",
  WORKFLOW_UNAVAILABLE: "WORKFLOW_UNAVAILABLE",
  /** BR-A02: the action is not open from the contract's state. */
  INVALID_TRANSITION: "INVALID_TRANSITION",
  /** The caller's party or role may not take the action (same code as the chassis' guard). */
  FORBIDDEN: "PERMISSION_DENIED",
  /** REQUEST_CHANGES without saying what to change. */
  REASON_REQUIRED: "REASON_REQUIRED",
  /** BR-A08: CONFIRM of a version the terms have moved past; read the contract again. */
  CONFIRMATION_RESET: "CONFIRMATION_RESET",
} as const;

/** Codes of the chassis' draftProblems renamed to this service's set. */
const RENAMED: Record<string, string> = {
  PENALTY_OVER_LEGAL_CAP: CODES.PENALTY_CAP,
};

/**
 * 422 with every field problem; `code` is the most important one (the legal cap first, since it
 * is the rule a reader looks for), the rest are listed in `errors`.
 */
export function unprocessable(problems: Record<string, string>) {
  const errors: FieldIssue[] = Object.entries(problems).map(
    ([field, code]) => ({ field, code: RENAMED[code] ?? code }),
  );
  const first =
    errors.find((issue) => issue.code === CODES.PENALTY_CAP) ?? errors[0];
  return new UnprocessableEntityException({ message: first.code, errors });
}
