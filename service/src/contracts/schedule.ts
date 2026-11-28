/**
 * Money and dates of milestones, moved from CodeCash `apps/api/src/domain/templates.ts`
 * (`shareOf`, `toCents`, `fromCents`, `scheduleDueDates`). Money is a decimal string in million
 * VND, computed in hundredths with bigint: never a float.
 */

export function toCents(value: string): bigint {
  const match = /^(-?)(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error(`INVALID_AMOUNT ${value}`);
  const cents =
    BigInt(match[2]) * 100n + BigInt((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -cents : cents;
}

export function fromCents(cents: bigint): string {
  const sign = cents < 0n ? "-" : "";
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

/** Two-decimal share of a decimal amount (percent with two decimals), rounded down. */
export function shareOf(totalMillion: string, percent: string): string {
  return fromCents((toCents(totalMillion) * toCents(percent)) / 10000n);
}

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/**
 * Due dates by stage sequence. A workflow's day offsets are a reference schedule scaled to the
 * contract period, so the stage with the largest offset falls on `endDate` (CodeCash: scaling the
 * median offsets reproduces all 405 Data Pack due dates within one day).
 */
export function scheduleDueDates(
  startDate: string,
  endDate: string,
  stages: { sequence: number; offsetDays: number }[],
): Record<number, string> {
  const span = Math.max(0, daysBetween(startDate, endDate));
  const reference = Math.max(0, ...stages.map((stage) => stage.offsetDays));
  return Object.fromEntries(
    stages.map((stage) => [
      stage.sequence,
      addDays(
        startDate,
        reference ? Math.round((stage.offsetDays * span) / reference) : 0,
      ),
    ]),
  );
}

export interface Stage {
  sequence: number;
  type: string;
  name: string;
  paymentPercent: string;
  eventTypes: string[];
  latePenalty: boolean;
  offsetDays: number;
  approval: "CONTRACT" | "NONE";
}

/**
 * The milestones of a draft cut from its workflow: amounts by share of the contract value, the
 * last one taking the remainder so the amounts always total the value (BR-A03), and due dates
 * scaled to the period.
 */
export function cutMilestones(
  stages: Stage[],
  valueMillion: string,
  startDate: string,
  endDate: string,
) {
  const ordered = [...stages].sort((a, b) => a.sequence - b.sequence);
  const due = scheduleDueDates(startDate, endDate, ordered);
  let allocated = 0n;
  return ordered.map((stage, index) => {
    const value =
      index === ordered.length - 1
        ? fromCents(toCents(valueMillion) - allocated)
        : shareOf(valueMillion, stage.paymentPercent);
    allocated += toCents(value);
    return {
      sequence: stage.sequence,
      type: stage.type,
      name: stage.name,
      paymentPercent: stage.paymentPercent,
      valueMillion: value,
      dueDate: due[stage.sequence],
      eventTypes: stage.eventTypes,
      latePenalty: stage.latePenalty,
      approval: stage.approval,
      source: "WORKFLOW" as const,
    };
  });
}
