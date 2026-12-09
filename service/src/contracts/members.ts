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

/**
 * The roles a member may hold on a contract and the party each belongs to: the supplier's own role,
 * every other one the buyer's (the signing and approval roles of the templates and policies).
 */
export const ROLE_PARTY: Record<string, Party> = {
  CONTRACT_OWNER: "BUYER",
  LEGAL_REVIEWER: "BUYER",
  FINANCE_APPROVER: "BUYER",
  SECONDARY_APPROVER: "BUYER",
  SUPPLIER: "SUPPLIER",
};

export const MEMBER_CODES = {
  /** A person listed twice, a duty on an unknown milestone or given twice, the editor left out. */
  INVALID: "INVALID_MEMBER",
  /** A signing or approval role of the other party (a buyer member as SUPPLIER, and back). */
  ROLE_WRONG_SIDE: "ROLE_WRONG_SIDE",
  /** BR-A06: a milestone nobody carries out. */
  EXECUTOR_MISSING: "EXECUTOR_MISSING",
  /** BR-A06: a milestone with documents of a party nobody of that party carries out. */
  EXECUTOR_WRONG_SIDE: "EXECUTOR_WRONG_SIDE",
  /** BR-A06: a member submitting a document that belongs to the other party. */
  EVENT_WRONG_SIDE: "EVENT_WRONG_SIDE",
  /** BR-A07: the same person carrying out and approving one milestone. */
  SOD_CONFLICT: "SOD_CONFLICT",
} as const;

/**
 * The party that submits each business document (BR-A06, as in the decision policy pack
 * `case4_btc.json`): the buyer confirms, the supplier delivers and invoices.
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

/** The party that submits a document type: the evidence catalogue's, else the built-in one. */
export type SideOf = (type: string) => Party | undefined;
export const builtInSide: SideOf = (type) => EVENT_SIDE[type];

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
    // A known role must be of the member's party; other roles (an organisation's own) pass.
    const side = member.role ? ROLE_PARTY[member.role] : undefined;
    if (side && side !== member.party)
      problems[`members.${index}.role`] = MEMBER_CODES.ROLE_WRONG_SIDE;
  });
  if (!seen.has(editorId)) problems.members = MEMBER_CODES.INVALID;
  return problems;
}

/**
 * BR-A06: every document type belongs to exactly one party, so a member only submits documents of
 * their own party (`EVENT_SIDE`); every milestone has at least one person carrying it out, and
 * each party with documents on it has someone carrying it out (a delivery is the supplier's work;
 * a UAT with an invoice needs both): else nobody may submit part of
 * the milestone's evidence and it stays stuck. A milestone without documents goes to either party.
 */
export function executorProblems(
  members: Member[],
  milestones: { sequence: number; eventTypes?: string[] }[],
  sideOf: SideOf = builtInSide,
): Record<string, string> {
  const problems: Record<string, string> = {};
  members.forEach((member, index) => {
    if ((member.eventTypes ?? []).some((type) => sideOf(type) !== member.party))
      problems[`members.${index}.eventTypes`] = MEMBER_CODES.EVENT_WRONG_SIDE;
  });
  milestones.forEach((milestone, index) => {
    const carried = members.some((member) =>
      member.duties.some(
        (duty) =>
          duty.sequence === milestone.sequence && duty.duty === "EXECUTOR",
      ),
    );
    if (!carried) {
      problems[`milestones.${index}`] = MEMBER_CODES.EXECUTOR_MISSING;
      return;
    }
    const sides = new Set((milestone.eventTypes ?? []).map(sideOf));
    const carriedBy = (party: Party) =>
      members.some(
        (member) =>
          member.party === party &&
          member.duties.some(
            (duty) =>
              duty.sequence === milestone.sequence && duty.duty === "EXECUTOR",
          ),
      );
    if ([...sides].some((side) => !side || !carriedBy(side)))
      problems[`milestones.${index}`] = MEMBER_CODES.EXECUTOR_WRONG_SIDE;
  });
  return problems;
}

/**
 * The role of each party that may submit its documents at execution (`evidence:submit`, and
 * execution's party check): the buyer's contract officer, the supplier. The contract owner and the
 * approvers do not submit, so they stay free to approve.
 */
export const SUBMITTER_ROLE: Record<Party, string> = {
  BUYER: "LEGAL_REVIEWER",
  SUPPLIER: "SUPPLIER",
};

/** Documents execution counts as done by the signing itself: nobody submits them. */
const SIGNED_BY_SIGNING = new Set(["CONTRACT_SIGNED"]);

/**
 * Whether every party with documents on a milestone has one of its executors holding the role
 * that may submit them (`SUBMITTER_ROLE`). A supplier member without a role counts, since every
 * supplier account is a SUPPLIER; a buyer member must say LEGAL_REVIEWER. Keyed `milestones.<i>`.
 */
export function submitterProblems(
  members: Member[],
  milestones: { sequence: number; eventTypes?: string[] }[],
  sideOf: SideOf = builtInSide,
): Record<string, string> {
  const problems: Record<string, string> = {};
  milestones.forEach((milestone, index) => {
    const sides = new Set(
      (milestone.eventTypes ?? [])
        .filter((type) => !SIGNED_BY_SIGNING.has(type))
        .map(sideOf),
    );
    const submits = (party: Party) =>
      members.some(
        (member) =>
          member.party === party &&
          (member.role === SUBMITTER_ROLE[party] ||
            (party === "SUPPLIER" && !member.role)) &&
          member.duties.some(
            (duty) =>
              duty.sequence === milestone.sequence && duty.duty === "EXECUTOR",
          ),
      );
    if ([...sides].some((side) => side && !submits(side)))
      problems[`milestones.${index}`] = "EVIDENCE_ROLE_MISSING";
  });
  return problems;
}

/**
 * BR-A07, separation of duties: nobody approves a milestone they carry out, so a person never
 * signs off their own work.
 */
export function sodProblems(members: Member[]): Record<string, string> {
  const problems: Record<string, string> = {};
  members.forEach((member, index) => {
    const executes = new Set(
      member.duties
        .filter((duty) => duty.duty === "EXECUTOR")
        .map((duty) => duty.sequence),
    );
    if (
      member.duties.some(
        (duty) => duty.duty === "APPROVER" && executes.has(duty.sequence),
      )
    )
      problems[`members.${index}.duties`] = MEMBER_CODES.SOD_CONFLICT;
  });
  return problems;
}
