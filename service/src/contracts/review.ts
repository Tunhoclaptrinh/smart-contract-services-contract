/**
 * Whether a draft may be sent for review (SUBMIT_REVIEW, PHAN_TICH_THIET_KE.md §5.1). A draft may
 * be saved half done; sending it checks everything the other party will be asked to agree on:
 * the milestones (BR-A03, BR-A04), the duties (BR-A06, BR-A07), the signers and the people who
 * approve the milestones under the approval policy.
 */
import { CODES } from "./errors";
import {
  executorProblems,
  sodProblems,
  submitterProblems,
  type Member,
  type SideOf,
} from "./members";
import { milestoneProblems, type Milestone } from "./milestones";
import { approvalRolesOf } from "./package";
import { approvalPolicyProblems, type ApprovalTier } from "./legal";

const MAX_SIGNERS = 4;

export interface ReviewDraft {
  startDate: string;
  endDate: string;
  milestones: Milestone[];
  members: Member[];
  signers: { party: "BUYER" | "SUPPLIER"; userId: string }[];
  /**
   * The signing order of the template the draft was made from (`templateSnapshot.signerRoles`,
   * "SUPPLIER;FINANCE_APPROVER;CONTRACT_OWNER"); older drafts made before it was copied have none.
   */
  signerRoles?: string;
  /** The approval policy (`SINGLE_BUYER_APPROVAL`…): the roles that approve each milestone. */
  approvalPolicy?: string;
  /** Whole VND: above the line the policy needs two approvers (drafts saved before the check). */
  valueVnd?: string;
  /** The approval tiers the administrator set (`approval-tiers`); the defaults when not given. */
  approvalTiers?: ApprovalTier[];
}

/** The party a signing role belongs to: the supplier's own role, every other one the buyer's. */
const partyOfRole = (role: string) =>
  role === "SUPPLIER" ? "SUPPLIER" : "BUYER";

/**
 * Every reason the draft cannot go to review yet, keyed by field like a 422 of the edits. Empty
 * when it may be sent.
 */
export function reviewProblems(
  draft: ReviewDraft,
  sideOf?: SideOf,
): Record<string, string> {
  const { milestones, members, signers } = draft;
  const problems: Record<string, string> = {
    // The milestones as they stand, checked as if they were sent again as edits.
    ...milestoneProblems(
      milestones,
      milestones.map(({ sequence, paymentPercent, dueDate }) => ({
        sequence,
        paymentPercent,
        dueDate,
      })),
      { startDate: draft.startDate, endDate: draft.endDate },
    ),
    ...executorProblems(members, milestones, sideOf),
    ...sodProblems(members),
  };

  // Edits allow no signer yet; the review needs one to four, each a member of their party.
  if (!signers.length || signers.length > MAX_SIGNERS)
    problems.signers = CODES.SIGNER_COUNT;
  signers.forEach((signer, index) => {
    const member = members.find((row) => row.userId === signer.userId);
    if (member?.party !== signer.party)
      problems[`signers.${index}.userId`] = CODES.INVALID_SIGNER;
  });

  // The template fixes who signs and in which order: one signer per role, of that role's party,
  // and of that role when the member's role is known (the template's signing order).
  const roles = draft.signerRoles ? draft.signerRoles.split(";") : [];
  if (roles.length) {
    if (signers.length !== roles.length)
      problems.signers = CODES.SIGNER_ORDER_MISMATCH;
    roles.forEach((role, index) => {
      const signer = signers[index];
      if (!signer) return;
      const member = members.find((row) => row.userId === signer.userId);
      if (
        signer.party !== partyOfRole(role) ||
        (member?.role !== undefined && member.role !== role)
      )
        problems[`signers.${index}.userId`] = CODES.SIGNER_ORDER_MISMATCH;
    });
  }
  // Execution waits on each role of the policy to approve a milestone (`approvalRoles` of the
  // package); a role nobody on the buyer's side holds would leave the milestones stuck.
  const needed = [
    ...new Set(
      milestones.flatMap((m) => approvalRolesOf(m, draft.approvalPolicy ?? "")),
    ),
  ];
  const missing = needed.filter(
    (role) =>
      !members.some((row) => row.party === "BUYER" && row.role === role),
  );
  if (missing.length) problems.members = CODES.APPROVAL_ROLE_MISSING;
  // Payment of an eligible milestone is ordered by the buyer's finance approver on the contract.
  else if (
    !members.some(
      (row) => row.party === "BUYER" && row.role === "FINANCE_APPROVER",
    )
  )
    problems.members = CODES.PAYER_MISSING;
  // Who submits the documents at execution must hold the role allowed to (else nobody can).
  for (const [key, code] of Object.entries(
    submitterProblems(members, milestones, sideOf),
  ))
    problems[key] ??= code;
  // BR-A07 for the roles that approve: a person carrying out a milestone may hold one of them only
  // when another role, held by someone else, approves it too. Under a one-person policy the
  // contract owner carrying out a milestone would otherwise sign off their own work alone.
  milestones.forEach((milestone, index) => {
    const roles = approvalRolesOf(milestone, draft.approvalPolicy ?? "");
    // A role nobody holds is said once, at `members`, before who holds the others matters.
    if (!roles.length || missing.length) return;
    const carries = (row: (typeof members)[number]) =>
      row.duties.some(
        (duty) =>
          duty.sequence === milestone.sequence && duty.duty === "EXECUTOR",
      );
    const holders = members.filter(
      (row) => row.party === "BUYER" && roles.includes(row.role ?? ""),
    );
    if (holders.some(carries) && !holders.some((row) => !carries(row)))
      problems[`milestones.${index}`] ??= CODES.SELF_APPROVAL;
  });
  Object.assign(
    problems,
    approvalPolicyProblems(
      draft.valueVnd,
      draft.approvalPolicy,
      draft.approvalTiers,
    ),
  );
  return problems;
}
