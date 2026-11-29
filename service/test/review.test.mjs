// Sending a draft for review (contracts/review.ts): milestones, duties and signers checked again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewProblems } from "../dist/contracts/review.js";

const milestone = (sequence, paymentPercent, dueDate) => ({
  sequence,
  type: `STAGE_${sequence}`,
  name: `Stage ${sequence}`,
  paymentPercent,
  valueMillion: "0.00",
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
