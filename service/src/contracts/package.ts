/** The schema fields owned by contract; signing adds schema, document and signatures. */
import {
  withEvaluationTerms,
  type ContractPackageV1,
  type RecordEntity,
} from "@sc/nest-common";
import { ConflictException } from "@nestjs/common";
import { configuredRuleSet } from "../templates/rule-sets";
import { CODES } from "./errors";
import { legalProfileOf } from "./legal";
import type { Duty, Member } from "./members";
import { CUSTOM_MILESTONE, type Milestone } from "./milestones";

/** States whose terms are final: the parties agreed, so the package may be built. */
export const PACKAGE_STATES = new Set(["AGREED", "SIGNING", "ACTIVE"]);

/**
 * Who approves a milestone needing the contract's approval, by the approval policy (agreed 28/11):
 * an automatic policy approves by its conditions, so nobody.
 */
/** The roles that approve a milestone under each approval policy (decision, execution read them). */
export const APPROVAL_ROLES: Record<string, string[]> = {
  AUTO_IF_ALL_CONDITIONS: [],
  SINGLE_BUYER_APPROVAL: ["CONTRACT_OWNER"],
  DUAL_APPROVAL: ["CONTRACT_OWNER", "SECONDARY_APPROVER"],
  FINANCE_PLUS_OWNER: ["CONTRACT_OWNER", "FINANCE_APPROVER"],
};

/**
 * The roles that approve a milestone: the policy's, none when its approval was waived. A "Mốc
 * khác" has no rule of its own in decision, so a person always approves it: the contract owner
 * when the policy approves by conditions alone.
 */
export function approvalRolesOf(
  milestone: { type: string; approval?: string },
  policy: string,
): string[] {
  const roles = APPROVAL_ROLES[policy] ?? [];
  if (milestone.type === CUSTOM_MILESTONE)
    return roles.length ? [...roles] : ["CONTRACT_OWNER"];
  return milestone.approval === "NONE" ? [] : [...roles];
}

type PackageMember = ContractPackageV1["members"][number];

export type PackageTerms = Pick<
  ContractPackageV1,
  "contract" | "parties" | "milestones" | "members" | "ruleSet"
>;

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
  const ruleSet = configuredRuleSet(row);
  if (!ruleSet) throw new ConflictException(CODES.RULE_SET_UNAVAILABLE);
  if (
    typeof row.buyerName !== "string" ||
    !row.buyerName.trim() ||
    typeof row.supplierName !== "string" ||
    !row.supplierName.trim()
  )
    throw new ConflictException(CODES.PARTY_NAME_UNAVAILABLE);
  const policy = String(row.approvalPolicy);
  const milestones = (row.milestones ?? []) as Milestone[];
  return withEvaluationTerms({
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
    },
    parties: {
      buyer: { id: String(row.organizationId), name: row.buyerName.trim() },
      supplier: { id: String(row.supplierId), name: row.supplierName.trim() },
    },
    milestones: [...milestones]
      .sort((a, b) => a.sequence - b.sequence)
      .map((milestone) => ({
        sequence: milestone.sequence,
        type: milestone.type,
        due: milestone.dueDate,
        percent: milestone.paymentPercent,
        plannedVnd: milestone.plannedVnd,
        requiredEvents: [...milestone.eventTypes],
        approvalRoles: approvalRolesOf(milestone, policy),
        graceDays: Number(row.graceDays),
        penaltyRatePct: String(row.penaltyRatePct),
        maxPenaltyPct: String(row.maxPenaltyPct),
        latePenalty: milestone.latePenalty,
      })),
    members: packageMembers((row.members ?? []) as Member[]),
    ruleSet,
  });
}
