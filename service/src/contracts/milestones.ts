/**
 * Hand edits of the milestones cut from the workflow (BR-A03, BR-A04): a person changes the share,
 * due date, required documents, late penalty and approval of each, and, drafting in the app, may
 * add a milestone of a type the rule set scores or remove one. The list is renumbered 1..n in the
 * order sent; added milestones and removed ones of the workflow show the draft differs from it.
 */
import { validIsoDate } from "@sc/nest-common";
import { splitVnd } from "./money";
import { fromCents, toCents } from "./schedule";

export const MILESTONE_CODES = {
  /** A milestone sent twice or unknown, or none left. */
  EDIT_INVALID: "MILESTONE_EDIT_INVALID",
  /** BR-A03: shares positive and totalling 100.00. */
  SPLIT: "PAYMENT_SPLIT_INVALID",
  /** BR-A04: due dates inside the contract period, never before the previous milestone. */
  DATES: "MILESTONE_DATES_INVALID",
} as const;

/**
 * "Mốc khác": the milestone type every rule set offers for what its own types do not cover. The
 * drafter names it; decision has no rule of its own for it, so a person always approves it
 * (`approvalRolesOf`): its approval cannot be waived.
 */
export const CUSTOM_MILESTONE = "OTHER";

/** The most milestones a contract carries. */
export const MAX_MILESTONES = 8;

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
  /**
   * What the documents must show, in the drafter's words ("signed by both technicians, with
   * photos"): printed in Article 4 and read by whoever approves the milestone. Empty: nothing more.
   */
  evidenceNote?: string;
  /** WORKFLOW: as cut; EDITED: changed by hand; ADDED: added by the drafter, not in the workflow. */
  source: "WORKFLOW" | "EDITED" | "ADDED";
}

/** A milestone of the workflow the drafter removed, kept to show the draft differs from it. */
export interface RemovedMilestone {
  type: string;
  name: string;
}

export interface MilestoneEdit {
  /** The milestone edited; left out for one added (`type`). */
  sequence?: number;
  /** A new milestone of this type of the rule set; `sequence` is then ignored. */
  type?: string;
  /** The name of a "Mốc khác" (`CUSTOM_MILESTONE`), which the drafter gives. */
  name?: string;
  paymentPercent: string;
  dueDate: string;
  /** Left out: the milestone keeps what it has (a new one, what its type suggests). */
  eventTypes?: string[];
  latePenalty?: boolean;
  approval?: "CONTRACT" | "NONE";
  /** Left out: kept; empty clears it. */
  evidenceNote?: string;
}

/** What a new milestone of a type starts with: the milestone type catalogue's row. */
export interface MilestoneDefaults {
  type: string;
  name: string;
  eventTypes: string[];
  latePenalty: boolean;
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
  // Milestones kept, by their sequence; added ones carry a type instead.
  const sent = edits
    .filter((edit) => edit.type === undefined)
    .map((edit) => edit.sequence);
  if (
    !edits.length ||
    edits.length > MAX_MILESTONES ||
    new Set(sent).size !== sent.length ||
    !sent.every(
      (sequence) => sequence !== undefined && known.includes(sequence),
    )
  )
    return { milestones: MILESTONE_CODES.EDIT_INVALID };

  const problems: Record<string, string> = {};
  const field = (edit: MilestoneEdit, name: string) =>
    `milestones.${edits.indexOf(edit)}.${name}`;

  // Only a "Mốc khác" takes a name, needs one, and is always approved by a person.
  for (const edit of edits) {
    const type =
      edit.type ?? current.find((m) => m.sequence === edit.sequence)?.type;
    if (type === CUSTOM_MILESTONE) {
      const name = edit.name?.trim();
      const kept = current.find((m) => m.sequence === edit.sequence)?.name;
      if (!name && (edit.type !== undefined || !kept))
        problems[field(edit, "name")] = "REQUIRED";
      if (edit.approval === "NONE")
        problems[field(edit, "approval")] = "APPROVAL_REQUIRED";
    } else if (edit.name !== undefined)
      problems[field(edit, "name")] = "INVALID_OPTION";
  }

  // BR-A03, in hundredths of a percent: 99.99 or 100.01 is refused, never rounded.
  let total = 0n;
  for (const edit of edits) {
    const percent = toCents(edit.paymentPercent);
    if (percent <= 0n)
      problems[field(edit, "paymentPercent")] = MILESTONE_CODES.SPLIT;
    total += percent;
  }
  if (total !== HUNDRED) problems.milestones = MILESTONE_CODES.SPLIT;

  // BR-A04, in the order sent (the new numbering): real calendar days, compared as strings.
  let previous = period.startDate;
  for (const edit of edits) {
    if (
      !validIsoDate(edit.dueDate) ||
      edit.dueDate < previous ||
      edit.dueDate > period.endDate
    ) {
      problems[field(edit, "dueDate")] = MILESTONE_CODES.DATES;
      continue;
    }
    previous = edit.dueDate;
  }
  return problems;
}

/**
 * The milestones with the edits applied, in the order sent and numbered 1..n. Amounts are
 * recomputed from the shares, the last one taking the remainder, so they always total the contract
 * value (BR-A03). A kept milestone that changed is marked EDITED; an added one is ADDED, named and
 * filled from its type (`defaults`). `renumbered` maps each kept milestone's old sequence to its
 * new one; `removed` lists the milestones of the workflow left out.
 */
export function applyMilestoneEdits(
  current: Milestone[],
  edits: MilestoneEdit[],
  valueVnd: string,
  defaults: (type: string) => MilestoneDefaults | undefined = () => undefined,
): {
  milestones: Milestone[];
  renumbered: Map<number, number>;
  removed: RemovedMilestone[];
} {
  const amounts = splitVnd(
    valueVnd,
    edits.map((edit) => edit.paymentPercent),
  );
  const renumbered = new Map<number, number>();
  const milestones = edits.map((edit, index): Milestone => {
    const sequence = index + 1;
    const paymentPercent = fromCents(toCents(edit.paymentPercent));
    if (edit.type !== undefined) {
      const base = defaults(edit.type);
      const custom = edit.type === CUSTOM_MILESTONE;
      return {
        sequence,
        type: edit.type,
        name: (custom && edit.name?.trim()) || base?.name || edit.type,
        paymentPercent,
        plannedVnd: amounts[index],
        dueDate: edit.dueDate,
        eventTypes: edit.eventTypes ?? base?.eventTypes ?? [],
        latePenalty: edit.latePenalty ?? base?.latePenalty ?? true,
        approval: custom ? "CONTRACT" : (edit.approval ?? "CONTRACT"),
        evidenceNote: edit.evidenceNote?.trim() ?? "",
        source: "ADDED",
      };
    }
    const milestone = current.find((m) => m.sequence === edit.sequence)!;
    renumbered.set(milestone.sequence, sequence);
    const custom = milestone.type === CUSTOM_MILESTONE;
    const next = {
      name: (custom && edit.name?.trim()) || milestone.name,
      paymentPercent,
      dueDate: edit.dueDate,
      eventTypes: edit.eventTypes ?? milestone.eventTypes,
      latePenalty: edit.latePenalty ?? milestone.latePenalty,
      approval: custom ? "CONTRACT" : (edit.approval ?? milestone.approval),
      evidenceNote: edit.evidenceNote?.trim() ?? milestone.evidenceNote ?? "",
    };
    const changed =
      next.name !== milestone.name ||
      next.paymentPercent !== milestone.paymentPercent ||
      next.dueDate !== milestone.dueDate ||
      next.eventTypes.join(";") !== milestone.eventTypes.join(";") ||
      next.latePenalty !== milestone.latePenalty ||
      next.approval !== milestone.approval ||
      next.evidenceNote !== (milestone.evidenceNote ?? "");
    return {
      ...milestone,
      ...next,
      sequence,
      plannedVnd: amounts[index],
      source:
        milestone.source === "ADDED"
          ? "ADDED"
          : changed
            ? "EDITED"
            : milestone.source,
    };
  });
  const removed = current
    .filter((m) => !renumbered.has(m.sequence) && m.source !== "ADDED")
    .map((m) => ({ type: m.type, name: m.name }));
  return { milestones, renumbered, removed };
}
