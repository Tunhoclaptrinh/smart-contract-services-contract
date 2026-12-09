// Shares and due dates of milestones (contracts/schedule.ts): no floats, amounts total the value.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cutMilestones,
  fromCents,
  scheduleDueDates,
  toCents,
} from "../dist/contracts/schedule.js";

test("percents round-trip through hundredths without floats", () => {
  assert.equal(toCents("1234.57"), 123457n);
  assert.equal(toCents("1000"), 100000n);
  assert.equal(toCents("0,5"), 50n);
  assert.equal(fromCents(123457n), "1234.57");
  assert.equal(fromCents(5n), "0.05");
  assert.throws(() => toCents("12.345"), /INVALID_AMOUNT/);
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
    "1234570000",
    "2026-12-01",
    "2027-03-01",
  );
  assert.deepEqual(
    milestones.map((m) => m.plannedVnd),
    ["246914000", "493828000", "370371000", "123457000"],
  );
  const total = milestones.reduce((s, m) => s + BigInt(m.plannedVnd), 0n);
  assert.equal(total, 1234570000n);
  assert.equal(milestones.at(-1).dueDate, "2027-03-01");
  assert.ok(milestones.every((m) => m.source === "WORKFLOW"));
});

// Rounding to nearest would give 67 + 33; the first share rounds down, the last takes the rest.
test("BR-A03: cut milestones round each share down", () => {
  const stages = ["66.67", "33.33"].map((percent, i) => ({
    sequence: i + 1,
    type: `T${i + 1}`,
    name: `Stage ${i + 1}`,
    paymentPercent: percent,
    eventTypes: [],
    latePenalty: true,
    offsetDays: (i + 1) * 10,
    approval: "CONTRACT",
  }));
  const milestones = cutMilestones(stages, "100", "2026-12-01", "2027-03-01");
  assert.deepEqual(
    milestones.map((m) => m.plannedVnd),
    ["66", "34"],
  );
});
