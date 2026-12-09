// Legal profile of a contract type (contracts/legal.ts): P1, BR-A05 cap by type.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvalPolicyProblems,
  legalProfileOf,
  penaltyCapProblems,
  tierOf,
} from "../dist/contracts/legal.js";
import { unprocessable } from "../dist/contracts/errors.js";

const TYPES = [
  "GOODS_SUPPLY",
  "SERVICES",
  "SOFTWARE_IMPLEMENTATION",
  "MAINTENANCE",
];

test("every contract type drafted here is commercial: cap 8%, Điều 301", () => {
  for (const type of TYPES) {
    const profile = legalProfileOf(type);
    assert.equal(profile.code, "COMMERCIAL", type);
    assert.equal(profile.maxPenaltyCapPct, "8.00");
    assert.match(profile.basis, /Điều 301/);
  }
});

test("an unknown type gets the strictest profile", () => {
  assert.equal(legalProfileOf("BARTER").code, "COMMERCIAL");
});

test("BR-A05: 8.00 passes, 8.01 is over the cap, never rounded", () => {
  assert.deepEqual(penaltyCapProblems("SERVICES", "8"), {});
  assert.deepEqual(penaltyCapProblems("SERVICES", "8.00"), {});
  assert.deepEqual(penaltyCapProblems("SERVICES", "8.01"), {
    maxPenaltyPct: "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT",
  });
  assert.deepEqual(penaltyCapProblems("MAINTENANCE", "12"), {
    maxPenaltyPct: "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT",
  });
});

test("unprocessable keeps PENALTY_CAP_EXCEEDS_LEGAL_LIMIT directly as primary code", () => {
  const err = unprocessable({
    title: "TITLE_REQUIRED",
    maxPenaltyPct: "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT",
  });
  const body = err.getResponse();
  assert.equal(body.message, "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT");
  assert.deepEqual(body.errors, [
    { field: "title", code: "TITLE_REQUIRED" },
    { field: "maxPenaltyPct", code: "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT" },
  ]);
});

// The default tiers: any policy up to and including 1 billion VND, two approvers strictly above it.
test("approval tiers: one dong above 1 billion needs two approvers", () => {
  assert.deepEqual(
    approvalPolicyProblems("1000000001", "SINGLE_BUYER_APPROVAL"),
    { approvalPolicy: "APPROVAL_POLICY_TOO_WEAK" },
  );
  assert.deepEqual(
    approvalPolicyProblems("1000000000", "SINGLE_BUYER_APPROVAL"),
    {},
  );
  assert.deepEqual(
    approvalPolicyProblems("1500000000", "FINANCE_PLUS_OWNER"),
    {},
  );
});

// tierOf sorts by value itself, so the administrator may list the tiers in any order.
test("approval tiers given out of order still pick the highest one passed", () => {
  const tiers = [
    { aboveVnd: "5000000000", policies: ["FINANCE_PLUS_OWNER"] },
    { aboveVnd: "0", policies: ["SINGLE_BUYER_APPROVAL", "DUAL_APPROVAL"] },
    { aboveVnd: "1000000000", policies: ["DUAL_APPROVAL"] },
  ];
  assert.equal(tierOf("500", tiers).aboveVnd, "0");
  assert.equal(tierOf("1000000001", tiers).aboveVnd, "1000000000");
  assert.equal(tierOf("5000000001", tiers).aboveVnd, "5000000000");
  assert.deepEqual(
    approvalPolicyProblems("2000000000", "SINGLE_BUYER_APPROVAL", tiers),
    { approvalPolicy: "APPROVAL_POLICY_TOO_WEAK" },
  );
  assert.deepEqual(
    approvalPolicyProblems("2000000000", "DUAL_APPROVAL", tiers),
    {},
  );
  assert.deepEqual(
    approvalPolicyProblems("6000000000", "DUAL_APPROVAL", tiers),
    { approvalPolicy: "APPROVAL_POLICY_TOO_WEAK" },
  );
});

// Pins current behaviour: a value that is not whole VND digits falls in no tier, so no policy is
// refused here (the value itself is checked elsewhere, on the edit).
test("approval tiers: a value that is not digits is not checked", () => {
  assert.equal(tierOf("abc", [{ aboveVnd: "0", policies: [] }]), undefined);
  assert.deepEqual(approvalPolicyProblems("abc", "SINGLE_BUYER_APPROVAL"), {});
  assert.deepEqual(
    approvalPolicyProblems(undefined, "SINGLE_BUYER_APPROVAL"),
    {},
  );
});
