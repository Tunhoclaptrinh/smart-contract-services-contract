// Legal profile of a contract type (contracts/legal.ts): P1, BR-A05 cap by type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { legalProfileOf, penaltyCapProblems } from "../dist/contracts/legal.js";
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
