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
  ],
  signers: [
    { party: "BUYER", userId: "u-buyer" },
    { party: "SUPPLIER", userId: "u-seller" },
  ],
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
  const dual = { ...ready(), approvalPolicy: "FINANCE_PLUS_OWNER" };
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
  dual.members[2].duties = [{ sequence: 1, duty: "EXECUTOR" }];
  assert.deepEqual(reviewProblems(dual), { "milestones.0": "SELF_APPROVAL" });
});
