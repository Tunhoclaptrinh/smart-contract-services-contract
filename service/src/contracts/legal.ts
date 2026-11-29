/**
 * Legal profile of a contract type (DINH_VI_SAN_PHAM.md P1): which law caps the penalty and how
 * the draft is checked against it. Every type drafted here is commerce between traders, so all
 * map to COMMERCIAL; a new profile (civil, public construction) is one more row here.
 */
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
    ? { maxPenaltyPct: "PENALTY_OVER_LEGAL_CAP" }
    : {};
}

/**
 * P2, late payment (Luật Thương mại 2005, Điều 306): what a new draft proposes when the drafter
 * states no payment terms (CodeCash late-payment.ts). Payment (TV5) computes the interest; the
 * rate is a placeholder the parties change, Điều 306 points to the market rate for overdue debt.
 */
export const DEFAULT_PAYMENT_TERMS = {
  paymentTermDays: 30,
  latePaymentRatePct: "10.00",
  basis: "Luật Thương mại 2005, Điều 306",
} as const;
