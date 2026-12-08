/**
 * The company's standard terms, as a contract playbook (Ironclad Playbooks, Harvey): for each term
 * the standard position and, optionally, a fallback the company still accepts. A draft term is
 * standard, needs review (between the fallback and the standard) or is unacceptable (beyond the
 * fallback). It is flagged for the buyer, never refused: the legal cap (BR-A05) stays the hard check.
 */
import { toCents } from "./schedule";

/** The terms a playbook may set, each with the direction that favours the buyer. */
export const STANDARD_FIELDS = {
  /** Late delivery penalty, % per day: the buyer wants at least this much. */
  penaltyRatePct: { op: "MIN", kind: "decimal" },
  /** Penalty cap, % of the value: at least this much. */
  maxPenaltyPct: { op: "MIN", kind: "decimal" },
  /** Days of grace before the penalty runs: at most this many. */
  graceDays: { op: "MAX", kind: "days" },
  /** Days the buyer has to pay (P2): at least this many. */
  paymentTermDays: { op: "MIN", kind: "days" },
} as const;

export type StandardField = keyof typeof STANDARD_FIELDS;
export const STANDARD_FIELD_NAMES = Object.keys(
  STANDARD_FIELDS,
) as StandardField[];

export interface TermStandard {
  field: StandardField;
  /** The standard position: a decimal string for a percent, whole days otherwise. */
  standard: string;
  /** The weakest position still accepted after review; none: anything short is unacceptable. */
  fallback?: string | null;
  /** Guidance for the drafter (Ironclad's position notes): why this position, what to do. */
  note?: string | null;
}

/** What the platform starts every company with until its administrator sets its own. */
export const DEFAULT_TERM_STANDARDS: TermStandard[] = [
  { field: "penaltyRatePct", standard: "0.10", fallback: "0.05" },
  { field: "maxPenaltyPct", standard: "8.00", fallback: "5.00" },
  { field: "graceDays", standard: "5", fallback: "10" },
  { field: "paymentTermDays", standard: "30", fallback: "15" },
];

export type TermVerdict = "REVIEW" | "UNACCEPTABLE";

export interface TermWarning {
  field: StandardField;
  verdict: TermVerdict;
  /** What the draft states. */
  actual: string;
  op: "MIN" | "MAX";
  standard: string;
  fallback: string | null;
  /** The playbook's guidance for the term, when it has some. */
  note?: string;
}

/** A position as a whole number to compare: hundredths of a percent, or days × 100. */
export function positionOf(field: StandardField, value: string | number) {
  return STANDARD_FIELDS[field].kind === "decimal"
    ? toCents(String(value))
    : BigInt(Math.trunc(Number(value))) * 100n;
}

/** `a` is at least as good for the buyer as `b`. */
const meets = (field: StandardField, a: string | number, b: string | number) =>
  STANDARD_FIELDS[field].op === "MIN"
    ? positionOf(field, a) >= positionOf(field, b)
    : positionOf(field, a) <= positionOf(field, b);

/** A fallback must be weaker than (or equal to) its standard, or it never applies. */
export function fallbackProblem(standard: TermStandard) {
  return standard.fallback != null &&
    standard.fallback !== "" &&
    !meets(standard.field, standard.standard, standard.fallback)
    ? "TERM_FALLBACK_STRICTER"
    : undefined;
}

/**
 * The terms of a draft that miss the standard position, in the playbook's order. A term the draft
 * leaves out (no late payment terms, say) is not compared.
 */
export function termWarnings(
  terms: Partial<Record<StandardField, string | number | null>>,
  standards: TermStandard[],
): TermWarning[] {
  return standards.flatMap((row) => {
    const actual = terms[row.field];
    if (actual === undefined || actual === null || actual === "") return [];
    if (meets(row.field, actual, row.standard)) return [];
    const fallback = row.fallback ? row.fallback : null;
    return [
      {
        field: row.field,
        verdict:
          fallback !== null && meets(row.field, actual, fallback)
            ? "REVIEW"
            : "UNACCEPTABLE",
        actual: String(actual),
        op: STANDARD_FIELDS[row.field].op,
        standard: row.standard,
        fallback,
        ...(row.note ? { note: row.note } : {}),
      },
    ];
  });
}

/**
 * A legal reviewer's decision on the unacceptable terms of a draft (Ironclad: a deviation from the
 * playbook routes to legal before signature, who approves or rejects it with a reason), with the
 * terms as they stood when decided.
 */
export interface DeviationReview {
  decision: "APPROVED" | "REJECTED";
  userId: string;
  name: string;
  role: string;
  at: string;
  note: string | null;
  terms: { field: StandardField; actual: string }[];
}

/** The terms beyond the fallback: those that need a legal reviewer before signature. */
export const unacceptable = (warnings: TermWarning[]) =>
  warnings.filter((warning) => warning.verdict === "UNACCEPTABLE");

/**
 * Whether an approval still holds: every unacceptable term now is one approved, at the same value
 * (a term changed after the approval needs approving again).
 */
export function approvalCovers(
  review: DeviationReview | null | undefined,
  warnings: TermWarning[],
) {
  const approved = review?.decision === "APPROVED" ? review : undefined;
  return unacceptable(warnings).every((warning) =>
    approved?.terms.some(
      (term) => term.field === warning.field && term.actual === warning.actual,
    ),
  );
}
