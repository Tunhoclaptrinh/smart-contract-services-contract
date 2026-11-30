// Money and due dates of milestones (contracts/schedule.ts): no floats, amounts total the value.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cutMilestones,
  fromCents,
  scheduleDueDates,
  shareOf,
  toCents,
} from "../dist/contracts/schedule.js";

test("decimal strings round-trip through hundredths without floats", () => {
  assert.equal(toCents("1234.57"), 123457n);
  assert.equal(toCents("1000"), 100000n);
  assert.equal(toCents("0,5"), 50n);
  assert.equal(fromCents(123457n), "1234.57");
  assert.equal(fromCents(5n), "0.05");
  assert.throws(() => toCents("12.345"), /INVALID_AMOUNT/);
});

test("a share is rounded down to the hundredth", () => {
  assert.equal(shareOf("1000.00", "40.00"), "400.00");
  assert.equal(shareOf("1234.57", "20.00"), "246.91");
  assert.equal(shareOf("0.10", "33.33"), "0.03");
});

test("due dates scale to the period; the largest offset falls on the end date", () => {
  const due = scheduleDueDates("2026-01-01", "2026-04-11", [
    { sequence: 1, offsetDays: 5 },
    { sequence: 2, offsetDays: 45 },
    { sequence: 3, offsetDays: 100 },
  ]);
  assert.deepEqual(due, { 1: "2026-01-06", 2: "2026-02-15", 3: "2026-04-11" });
});

test("cut milestones total the contract value exactly: the last takes the remainder", () => {
  const stages = ["20.00", "40.00", "30.00", "10.00"].map((percent, i) => ({
    sequence: i + 1,
    type: `T${i + 1}`,
    name: `Stage ${i + 1}`,
    paymentPercent: percent,
    eventTypes: ["DELIVERY"],
    latePenalty: true,
    offsetDays: (i + 1) * 10,
    approval: "CONTRACT",
  }));
  const milestones = cutMilestones(
    stages,
    "1234.57",
    "2026-12-01",
    "2027-03-01",
  );
  assert.deepEqual(
    milestones.map((m) => m.valueMillion),
    ["246.91", "493.82", "370.37", "123.47"],
  );
  const total = milestones.reduce((s, m) => s + toCents(m.valueMillion), 0n);
  assert.equal(total, toCents("1234.57"));
  assert.equal(milestones.at(-1).dueDate, "2027-03-01");
  assert.ok(milestones.every((m) => m.source === "WORKFLOW"));
});
