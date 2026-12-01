/**
 * The contract's part of the signed package (`contract-package.v1.json`, TV2_GOI_HOP_DONG.md): the
 * terms, the parties' ids, the milestones and the members in the package's shape. Signing (TV3)
 * adds the parties' names, the sealed document, the signatures and the rule set, then publishes
 * it in `contract.activated` for execution (TV4).
 */
import type { ContractPackageV1, RecordEntity } from "@sc/nest-common";
import { legalProfileOf } from "./legal";
import type { Duty, Member } from "./members";
import type { Milestone } from "./milestones";

/** States whose terms are final: the parties agreed, so the package may be built. */
export const PACKAGE_STATES = new Set(["AGREED", "SIGNING", "ACTIVE"]);

/**
 * Who approves a milestone needing the contract's approval, by the approval policy (agreed 28/11):
 * an automatic policy approves by its conditions, so nobody.
 */
const APPROVAL_ROLES: Record<string, string[]> = {
  AUTO_IF_ALL_CONDITIONS: [],
  SINGLE_BUYER_APPROVAL: ["CONTRACT_OWNER"],
  DUAL_APPROVAL: ["CONTRACT_OWNER", "SECONDARY_APPROVER"],
  FINANCE_PLUS_OWNER: ["CONTRACT_OWNER", "FINANCE_APPROVER"],
};

type PackageMember = ContractPackageV1["members"][number];

export interface PackageTerms {
  contract: ContractPackageV1["contract"] & {
    /** Added by the 28/11 agreement: payment (TV5) needs the late-payment terms. */
    paymentTermDays: number | null;
    latePaymentRatePct: string | null;
  };
  parties: { buyer: { id: string }; supplier: { id: string } };
  milestones: (ContractPackageV1["milestones"][number] & { name: string })[];
  members: PackageMember[];
}

/**
 * One entry per duty of each member, as the package lists them: the milestones of that duty, the
 * documents the member submits on their executor entry (else their first), and a member without a
 * duty as REPRESENTATIVE.
 */
function packageMembers(members: Member[]): PackageMember[] {
  return members.flatMap((member) => {
    const byDuty = new Map<Duty, number[]>();
    for (const { sequence, duty } of member.duties ?? [])
      byDuty.set(duty, [...(byDuty.get(duty) ?? []), sequence]);
    const entries: PackageMember[] = byDuty.size
      ? [...byDuty].map(([duty, sequences]) => ({
          userId: member.userId,
          side: member.party,
          duty,
          milestones: [...sequences].sort((a, b) => a - b),
        }))
      : [{ userId: member.userId, side: member.party, duty: "REPRESENTATIVE" }];
    if (member.eventTypes?.length) {
      const submitter =
        entries.find((entry) => entry.duty === "EXECUTOR") ?? entries[0];
      submitter.eventTypes = [...member.eventTypes];
    }
    return entries;
  });
}

/**
 * The package terms of an agreed contract. Pure: the amounts are copied as stored, so the
 * milestones' `plannedVnd` add up to `valueVnd` as the split made them (`splitVnd`); the late
 * penalty of the contract is copied to every milestone.
 */
export function toPackageTerms(row: RecordEntity): PackageTerms {
  const policy = String(row.approvalPolicy);
  const milestones = (row.milestones ?? []) as Milestone[];
  return {
    contract: {
      id: String(row.id),
      code: String(row.code),
      title: String(row.title),
      type: String(row.type),
      valueVnd: String(row.valueVnd),
      start: String(row.startDate),
      end: String(row.endDate),
      approvalPolicy: policy,
      legalProfile: String(
        row.legalProfile ?? legalProfileOf(String(row.type)).code,
      ),
      paymentTermDays: (row.paymentTermDays as number | undefined) ?? null,
      latePaymentRatePct:
        (row.latePaymentRatePct as string | undefined) ?? null,
    },
    parties: {
      buyer: { id: String(row.organizationId) },
      supplier: { id: String(row.supplierId) },
    },
    milestones: [...milestones]
      .sort((a, b) => a.sequence - b.sequence)
      .map((milestone) => ({
        sequence: milestone.sequence,
        type: milestone.type,
        name: milestone.name,
        due: milestone.dueDate,
        percent: milestone.paymentPercent,
        plannedVnd: milestone.plannedVnd,
        requiredEvents: [...milestone.eventTypes],
        approvalRoles:
          milestone.approval === "NONE"
            ? []
            : [...(APPROVAL_ROLES[policy] ?? [])],
        graceDays: Number(row.graceDays),
        penaltyRatePct: String(row.penaltyRatePct),
        maxPenaltyPct: String(row.maxPenaltyPct),
        latePenalty: milestone.latePenalty,
      })),
    members: packageMembers((row.members ?? []) as Member[]),
  };
}
