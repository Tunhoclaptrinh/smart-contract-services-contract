/**
 * Members of a contract and their duties on each milestone (PHAN_TICH_THIET_KE.md §4, BR-A06 and
 * BR-A07). A member is a person of one party; a duty says they carry out (EXECUTOR) or approve
 * (APPROVER) a milestone; `eventTypes` are the documents they submit.
 */

export type Party = "BUYER" | "SUPPLIER";
export type Duty = "EXECUTOR" | "APPROVER";

export interface Member {
  userId: string;
  party: Party;
  role?: string;
  duties: { sequence: number; duty: Duty }[];
  eventTypes?: string[];
}

export const MEMBER_CODES = {
  /** A person listed twice, a duty on an unknown milestone or given twice, the editor left out. */
  INVALID: "INVALID_MEMBER",
} as const;

/**
 * The party that submits each business document (CodeCash `AUTHORITY`, read from the engine policy
 * pack `case4_btc.json`): the buyer confirms, the supplier delivers and invoices.
 */
export const EVENT_SIDE: Record<string, Party> = {
  CONTRACT_SIGNED: "BUYER",
  KICKOFF_CONFIRMED: "BUYER",
  REQUIREMENTS_APPROVED: "BUYER",
  UAT_PASSED: "BUYER",
  ACCEPTANCE: "BUYER",
  DELIVERY: "SUPPLIER",
  INVOICE: "SUPPLIER",
  GO_LIVE: "SUPPLIER",
  SERVICE_ACTIVATED: "SUPPLIER",
  SERVICE_COMPLETED: "SUPPLIER",
  WARRANTY_COMPLETED: "SUPPLIER",
};

/**
 * Problems of the member list itself, keyed by field (`members.<index>...`): each person once,
 * duties only on milestones of the contract and each at most once, and the editor still a member
 * (else they would lose sight of the draft, BR-A01).
 */
export function memberProblems(
  members: Member[],
  sequences: number[],
  editorId: string,
): Record<string, string> {
  const problems: Record<string, string> = {};
  const seen = new Set<string>();
  members.forEach((member, index) => {
    const id = member.userId.trim();
    if (!id || seen.has(id))
      problems[`members.${index}.userId`] = MEMBER_CODES.INVALID;
    seen.add(id);
    const duties = member.duties.map((duty) => `${duty.sequence}:${duty.duty}`);
    if (
      new Set(duties).size !== duties.length ||
      !member.duties.every((duty) => sequences.includes(duty.sequence))
    )
      problems[`members.${index}.duties`] = MEMBER_CODES.INVALID;
  });
  if (!seen.has(editorId)) problems.members = MEMBER_CODES.INVALID;
  return problems;
}
