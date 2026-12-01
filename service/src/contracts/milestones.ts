/**
 * Hand edits of the milestones cut from the workflow (BR-A03, BR-A04): the workflow fixes how many
 * milestones there are and their type; a person changes the share, due date, required documents,
 * late penalty and approval of each.
 */
import { splitVnd } from "./money";
import { fromCents, toCents } from "./schedule";

export const MILESTONE_CODES = {
  /** A sequence of the workflow missing, repeated or unknown. */
  EDIT_INVALID: "MILESTONE_EDIT_INVALID",
  /** BR-A03: shares positive and totalling 100.00. */
  SPLIT: "PAYMENT_SPLIT_INVALID",
  /** BR-A04: due dates inside the contract period, never before the previous milestone. */
  DATES: "MILESTONE_DATES_INVALID",
} as const;

export interface Milestone {
  sequence: number;
  type: string;
  name: string;
  paymentPercent: string;
  /** Whole VND, the share of the contract value. */
  plannedVnd: string;
  dueDate: string;
  eventTypes: string[];
  latePenalty: boolean;
  approval: "CONTRACT" | "NONE";
  source: "WORKFLOW" | "EDITED";
}

export interface MilestoneEdit {
  sequence: number;
  paymentPercent: string;
  dueDate: string;
  /** Left out: the milestone keeps what it has. */
  eventTypes?: string[];
  latePenalty?: boolean;
  approval?: "CONTRACT" | "NONE";
}

const HUNDRED = 10000n;

/**
 * Every problem of the edits, keyed by field (`milestones.<index>.<field>` as sent, or
 * `milestones` for the whole list). Empty when the edits may be applied.
 */
export function milestoneProblems(
  current: Milestone[],
  edits: MilestoneEdit[],
  period: { startDate: string; endDate: string },
): Record<string, string> {
  const known = current.map((milestone) => milestone.sequence);
  const sent = edits.map((edit) => edit.sequence);
  if (
    sent.length !== known.length ||
    new Set(sent).size !== sent.length ||
    !sent.every((sequence) => known.includes(sequence))
  )
    return { milestones: MILESTONE_CODES.EDIT_INVALID };

  const problems: Record<string, string> = {};
  const field = (edit: MilestoneEdit, name: string) =>
    `milestones.${edits.indexOf(edit)}.${name}`;

  // BR-A03, in hundredths of a percent: 99.99 or 100.01 is refused, never rounded.
  let total = 0n;
  for (const edit of edits) {
    const percent = toCents(edit.paymentPercent);
    if (percent <= 0n)
      problems[field(edit, "paymentPercent")] = MILESTONE_CODES.SPLIT;
    total += percent;
  }
  if (total !== HUNDRED) problems.milestones = MILESTONE_CODES.SPLIT;

  // BR-A04, in sequence order: ISO dates compare as strings.
  let previous = period.startDate;
  for (const edit of [...edits].sort((a, b) => a.sequence - b.sequence)) {
    if (edit.dueDate < previous || edit.dueDate > period.endDate) {
      problems[field(edit, "dueDate")] = MILESTONE_CODES.DATES;
      continue;
    }
    previous = edit.dueDate;
  }
  return problems;
}

/**
 * The milestones with the edits applied. Amounts are recomputed from the shares, the last one
 * taking the remainder, so they always total the contract value (BR-A03). A milestone that
 * changed is marked EDITED.
 */
export function applyMilestoneEdits(
  current: Milestone[],
  edits: MilestoneEdit[],
  valueVnd: string,
): Milestone[] {
  const ordered = [...current].sort((a, b) => a.sequence - b.sequence);
  const editOf = (milestone: Milestone) =>
    edits.find((row) => row.sequence === milestone.sequence)!;
  const amounts = splitVnd(
    valueVnd,
    ordered.map((milestone) => editOf(milestone).paymentPercent),
  );
  return ordered.map((milestone, index) => {
    const edit = editOf(milestone);
    const next = {
      paymentPercent: fromCents(toCents(edit.paymentPercent)),
      dueDate: edit.dueDate,
      eventTypes: edit.eventTypes ?? milestone.eventTypes,
      latePenalty: edit.latePenalty ?? milestone.latePenalty,
      approval: edit.approval ?? milestone.approval,
    };
    const changed =
      next.paymentPercent !== milestone.paymentPercent ||
      next.dueDate !== milestone.dueDate ||
      next.eventTypes.join(";") !== milestone.eventTypes.join(";") ||
      next.latePenalty !== milestone.latePenalty ||
      next.approval !== milestone.approval;
    return {
      ...milestone,
      ...next,
      plannedVnd: amounts[index],
      source: changed ? "EDITED" : milestone.source,
    };
  });
}
