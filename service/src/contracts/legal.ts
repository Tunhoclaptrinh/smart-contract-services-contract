/**
 * Legal profile of a contract type (DINH_VI_SAN_PHAM.md P1): which law caps the penalty and how
 * the draft is checked against it. Every type drafted here is commerce between traders, so all
 * map to COMMERCIAL; a new profile (civil, public construction) is one more row here.
 */
import { CODES } from "./errors";
import { toCents } from "./schedule";

export interface LegalProfile {
  code: string;
  /** The highest penalty cap (% of the breached obligation) a draft may state. */
  maxPenaltyCapPct: string;
  /** The law it rests on, shown to the drafter. */
  basis: string;
}

export const LEGAL_PROFILES = {
  COMMERCIAL: {
    code: "COMMERCIAL",
    maxPenaltyCapPct: "8.00",
    basis: "Luật Thương mại 2005, Điều 301",
  },
} as const satisfies Record<string, LegalProfile>;

export type LegalProfileCode = keyof typeof LEGAL_PROFILES;

const PROFILE_OF_TYPE: Record<string, LegalProfileCode> = {
  GOODS_SUPPLY: "COMMERCIAL",
  SERVICES: "COMMERCIAL",
  SOFTWARE_IMPLEMENTATION: "COMMERCIAL",
  MAINTENANCE: "COMMERCIAL",
};

/** The profile of a contract type; an unknown type falls back to the strictest, COMMERCIAL. */
export function legalProfileOf(type: string): LegalProfile {
  return LEGAL_PROFILES[PROFILE_OF_TYPE[type] ?? "COMMERCIAL"];
}

/** BR-A05: the penalty cap of the draft above the profile's legal cap. */
export function penaltyCapProblems(
  type: string,
  maxPenaltyPct: string,
): Record<string, string> {
  const cap = legalProfileOf(type).maxPenaltyCapPct;
  return toCents(maxPenaltyPct) > toCents(cap)
    ? { maxPenaltyPct: CODES.PENALTY_CAP }
    : {};
}

/**
 * P2, late payment (Luật Thương mại 2005, Điều 306): what a new draft proposes when the drafter
 * states no payment terms. Payment (TV5) computes the interest; the rate is a placeholder the
 * parties change, Điều 306 points to the market rate for overdue debt.
 */
export const DEFAULT_PAYMENT_TERMS = {
  paymentTermDays: 30,
  latePaymentRatePct: "10.00",
  basis: "Luật Thương mại 2005, Điều 306",
} as const;

/**
 * Approval by amount, as companies set it (SAP, Coupa: an approver added above a value): each
 * tier names the approval policies a contract above its value may choose, the highest tier the
 * value passes applies. The system administrator edits the tiers (`/templates/approval-tiers`,
 * collection `approval-tiers`); these are the tiers before any edit: any policy up to 1 billion
 * VND, two approvers on each payment above it. Above rather than from 1 billion, so the seed
 * templates' default value (exactly 1 billion, one approver) still drafts as it is. Execution
 * and decision (TV5) apply the policy as chosen; this only keeps a contract from choosing one
 * weaker than its value allows.
 */
export interface ApprovalTier {
  /** Whole VND: the tier applies to a value strictly above this one ("0": every contract). */
  aboveVnd: string;
  /** The approval policies a contract in the tier may choose. */
  policies: string[];
}

export const DEFAULT_APPROVAL_TIERS: ApprovalTier[] = [
  {
    aboveVnd: "0",
    policies: [
      "AUTO_IF_ALL_CONDITIONS",
      "SINGLE_BUYER_APPROVAL",
      "DUAL_APPROVAL",
      "FINANCE_PLUS_OWNER",
    ],
  },
  { aboveVnd: "1000000000", policies: ["DUAL_APPROVAL", "FINANCE_PLUS_OWNER"] },
];

/** The tier a value falls in: the one with the highest `aboveVnd` below it. */
export function tierOf(valueVnd: string, tiers: ApprovalTier[]) {
  if (!/^\d+$/.test(valueVnd)) return undefined;
  const value = BigInt(valueVnd);
  return tiers
    .filter((tier) => value > BigInt(tier.aboveVnd))
    .sort((a, b) => (BigInt(a.aboveVnd) < BigInt(b.aboveVnd) ? 1 : -1))[0];
}

/** 422 `approvalPolicy` APPROVAL_POLICY_TOO_WEAK: a policy the value's tier does not allow. */
export function approvalPolicyProblems(
  valueVnd: unknown,
  policy: unknown,
  tiers: ApprovalTier[] = DEFAULT_APPROVAL_TIERS,
): Record<string, string> {
  const tier = tierOf(String(valueVnd ?? ""), tiers);
  return !tier || tier.policies.includes(String(policy))
    ? {}
    : { approvalPolicy: CODES.APPROVAL_POLICY_TOO_WEAK };
}
