// Sending a draft for review (contracts/review.ts): milestones, duties and signers checked again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewProblems } from "../dist/contracts/review.js";

const milestone = (sequence, paymentPercent, dueDate) => ({
  sequence,
  type: `STAGE_${sequence}`,
  name: `Stage ${sequence}`,
  paymentPercent,
  plannedVnd: "0",
  dueDate,
  eventTypes: [],
  latePenalty: true,
  approval: "CONTRACT",
  source: "WORKFLOW",
});
const ready = () => ({
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  milestones: [
    milestone(1, "40.00", "2026-03-01"),
    milestone(2, "60.00", "2026-09-01"),
  ],
  members: [
    {
      userId: "u-buyer",
      party: "BUYER",
      duties: [{ sequence: 1, duty: "EXECUTOR" }],
    },
    {
      userId: "u-seller",
      party: "SUPPLIER",
      duties: [{ sequence: 2, duty: "EXECUTOR" }],
    },
    {
      userId: "u-finance",
      party: "BUYER",
      role: "FINANCE_APPROVER",
      duties: [],
    },
  ],
  signers: [
    { party: "BUYER", userId: "u-buyer" },
    { party: "SUPPLIER", userId: "u-seller" },
  ],
});

/** The draft without its finance approver, for the checks of the approving roles. */
const withoutFinance = (draft) => ({
  ...draft,
  members: draft.members.filter((m) => m.userId !== "u-finance"),
});

test("a complete draft may be sent", () => {
  assert.deepEqual(reviewProblems(ready()), {});
});

test("a draft needs one to four signers", () => {
  const none = { ...ready(), signers: [] };
  assert.deepEqual(reviewProblems(none), { signers: "SIGNER_COUNT" });
});

test("a signer must be a member of the party they sign for", () => {
  const draft = ready();
  draft.signers = [
    { party: "BUYER", userId: "u-buyer" },
    { party: "SUPPLIER", userId: "u-stranger" },
  ];
  assert.deepEqual(reviewProblems(draft), {
    "signers.1.userId": "INVALID_SIGNER",
  });
  draft.signers = [
    { party: "BUYER", userId: "u-seller" },
    { party: "SUPPLIER", userId: "u-buyer" },
  ];
  assert.deepEqual(Object.keys(reviewProblems(draft)), [
    "signers.0.userId",
    "signers.1.userId",
  ]);
});

test("BR-A06: a milestone left without executor stops the review", () => {
  const draft = ready();
  draft.members[1].duties = [];
  assert.deepEqual(reviewProblems(draft), {
    "milestones.1": "EXECUTOR_MISSING",
  });
});

test("BR-A07 and BR-A03 are checked again", () => {
  const draft = ready();
  draft.members[0].duties.push({ sequence: 1, duty: "APPROVER" });
  draft.milestones[1].paymentPercent = "59.99";
  const problems = reviewProblems(draft);
  assert.equal(problems["members.0.duties"], "SOD_CONFLICT");
  assert.equal(problems.milestones, "PAYMENT_SPLIT_INVALID");
});

test("each role of the approval policy is held by a buyer member", () => {
  const dual = withoutFinance({
    ...ready(),
    approvalPolicy: "FINANCE_PLUS_OWNER",
  });
  assert.deepEqual(reviewProblems(dual), { members: "APPROVAL_ROLE_MISSING" });

  dual.members[0].role = "CONTRACT_OWNER";
  assert.deepEqual(reviewProblems(dual), { members: "APPROVAL_ROLE_MISSING" });

  // The supplier cannot stand in for the buyer's finance approver.
  dual.members[1].role = "FINANCE_APPROVER";
  assert.deepEqual(reviewProblems(dual), { members: "APPROVAL_ROLE_MISSING" });

  dual.members.push({
    userId: "u-finance",
    party: "BUYER",
    role: "FINANCE_APPROVER",
    duties: [],
  });
  dual.members[1].role = undefined;
  assert.deepEqual(reviewProblems(dual), {});
});

test("no approver is needed when the policy or every milestone waives approval", () => {
  const auto = { ...ready(), approvalPolicy: "AUTO_IF_ALL_CONDITIONS" };
  assert.deepEqual(reviewProblems(auto), {});
  const waived = { ...ready(), approvalPolicy: "DUAL_APPROVAL" };
  waived.milestones = waived.milestones.map((m) => ({
    ...m,
    approval: "NONE",
  }));
  assert.deepEqual(reviewProblems(waived), {});
});

test("BR-A07 by role: the only approver of a milestone may not also carry it out", () => {
  // One approver, the contract owner, who carries out milestone 1: they would approve it alone.
  const single = { ...ready(), approvalPolicy: "SINGLE_BUYER_APPROVAL" };
  single.members[0].role = "CONTRACT_OWNER";
  assert.deepEqual(reviewProblems(single), { "milestones.0": "SELF_APPROVAL" });

  // Another buyer member carries it out instead: the owner only approves.
  single.members[0].duties = [];
  single.members.push({
    userId: "u-clerk",
    party: "BUYER",
    duties: [{ sequence: 1, duty: "EXECUTOR" }],
  });
  assert.deepEqual(reviewProblems(single), {});

  // Two approving roles: the owner may carry it out, a second person approves it too.
  const dual = { ...ready(), approvalPolicy: "DUAL_APPROVAL" };
  dual.members[0].role = "CONTRACT_OWNER";
  dual.members.push({
    userId: "u-level2",
    party: "BUYER",
    role: "SECONDARY_APPROVER",
    duties: [],
  });
  assert.deepEqual(reviewProblems(dual), {});
  // Unless that second approver carries it out as well.
  dual.members[3].duties = [{ sequence: 1, duty: "EXECUTOR" }];
  assert.deepEqual(reviewProblems(dual), { "milestones.0": "SELF_APPROVAL" });
});

// Five signers, each a member of their party: only the count is wrong.
test("a draft with five signers is refused on the count", () => {
  const draft = ready();
  for (const n of [1, 2, 3])
    draft.members.push({ userId: `u-extra${n}`, party: "BUYER", duties: [] });
  draft.signers.push(
    ...[1, 2, 3].map((n) => ({ party: "BUYER", userId: `u-extra${n}` })),
  );
  assert.equal(draft.signers.length, 5);
  assert.deepEqual(reviewProblems(draft), { signers: "SIGNER_COUNT" });
});

// A draft under one-person approval where the owner only approves and a clerk carries out stage 1.
const singleOwner = () => {
  const draft = { ...ready(), approvalPolicy: "SINGLE_BUYER_APPROVAL" };
  draft.members[0].role = "CONTRACT_OWNER";
  draft.members[0].duties = [];
  draft.members.push({
    userId: "u-clerk",
    party: "BUYER",
    duties: [{ sequence: 1, duty: "EXECUTOR" }],
  });
  return draft;
};

// The tier rule runs inside the review: above 1 billion one approver is too weak.
test("the approval tier of the value is checked when the draft is sent", () => {
  const draft = singleOwner();
  draft.valueVnd = "1000000000";
  assert.deepEqual(reviewProblems(draft), {});
  draft.valueVnd = "1500000000";
  assert.deepEqual(reviewProblems(draft), {
    approvalPolicy: "APPROVAL_POLICY_TOO_WEAK",
  });
  // The administrator's tiers replace the defaults.
  draft.approvalTiers = [
    { aboveVnd: "0", policies: ["SINGLE_BUYER_APPROVAL"] },
    { aboveVnd: "2000000000", policies: ["DUAL_APPROVAL"] },
  ];
  assert.deepEqual(reviewProblems(draft), {});
  draft.valueVnd = "2000000001";
  assert.deepEqual(reviewProblems(draft), {
    approvalPolicy: "APPROVAL_POLICY_TOO_WEAK",
  });
});

// The finance approver carrying out a milestone is fine while the owner approves it too;
// once both approving roles carry it out, nobody else approves it.
test("BR-A07 by role under FINANCE_PLUS_OWNER", () => {
  const draft = withoutFinance(singleOwner());
  draft.approvalPolicy = "FINANCE_PLUS_OWNER";
  draft.members[2].role = "FINANCE_APPROVER";
  assert.deepEqual(reviewProblems(draft), {});
  draft.members[0].duties = [{ sequence: 1, duty: "EXECUTOR" }];
  assert.deepEqual(reviewProblems(draft), { "milestones.0": "SELF_APPROVAL" });
});

// The problem is keyed by the index of the milestone the owner carries out.
test("self-approval on the second milestone is reported at milestones.1", () => {
  const draft = singleOwner();
  draft.members[0].duties = [{ sequence: 2, duty: "EXECUTOR" }];
  assert.deepEqual(reviewProblems(draft), { "milestones.1": "SELF_APPROVAL" });
});

// The owner carries out stage 1 but nobody holds FINANCE_APPROVER: the missing role is said once.
test("SELF_APPROVAL is not reported while an approving role is missing", () => {
  const draft = withoutFinance({
    ...ready(),
    approvalPolicy: "FINANCE_PLUS_OWNER",
  });
  draft.members[0].role = "CONTRACT_OWNER";
  assert.deepEqual(reviewProblems(draft), { members: "APPROVAL_ROLE_MISSING" });
});

test("a contract nobody on the buyer's side can pay is not sent (PAYER_MISSING)", () => {
  const draft = ready();
  draft.members = draft.members.filter((m) => m.role !== "FINANCE_APPROVER");
  assert.deepEqual(reviewProblems(draft), { members: "PAYER_MISSING" });
});

test("documents are carried out by someone allowed to submit them (EVIDENCE_ROLE_MISSING)", () => {
  const draft = ready();
  draft.milestones[0].eventTypes = ["CONTRACT_SIGNED", "KICKOFF_CONFIRMED"];
  draft.milestones[1].eventTypes = ["DELIVERY"];
  // The buyer's executor holds no role: nobody may submit the kickoff at execution.
  assert.deepEqual(reviewProblems(draft), {
    "milestones.0": "EVIDENCE_ROLE_MISSING",
  });
  draft.members[0].role = "CONTRACT_OWNER";
  assert.deepEqual(reviewProblems(draft), {
    "milestones.0": "EVIDENCE_ROLE_MISSING",
  });
  draft.members[0].role = "LEGAL_REVIEWER";
  assert.deepEqual(reviewProblems(draft), {});
  // The signing is the evidence of CONTRACT_SIGNED: nobody needs to submit it.
  draft.members[0].role = undefined;
  draft.milestones[0].eventTypes = ["CONTRACT_SIGNED"];
  assert.deepEqual(reviewProblems(draft), {});
});
