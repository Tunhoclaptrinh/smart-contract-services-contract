// Hand edits of milestones (contracts/milestones.ts): BR-A03 split, BR-A04 dates, amounts recomputed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyMilestoneEdits,
  milestoneProblems,
} from "../dist/contracts/milestones.js";

const period = { startDate: "2026-01-01", endDate: "2026-12-31" };
const milestone = (sequence, paymentPercent, plannedVnd, dueDate) => ({
  sequence,
  type: `STAGE_${sequence}`,
  name: `Stage ${sequence}`,
  paymentPercent,
  plannedVnd,
  dueDate,
  eventTypes: ["DELIVERY"],
  latePenalty: true,
  approval: "CONTRACT",
  source: "WORKFLOW",
});
const current = [
  milestone(1, "30.00", "300000000", "2026-03-01"),
  milestone(2, "70.00", "700000000", "2026-09-01"),
];
const edit = (sequence, paymentPercent, dueDate) => ({
  sequence,
  paymentPercent,
  dueDate,
});

test("valid edits have no problems", () => {
  assert.deepEqual(
    milestoneProblems(
      current,
      [edit(1, "40", "2026-02-01"), edit(2, "60", "2026-12-31")],
      period,
    ),
    {},
  );
});

test("BR-A03: shares totalling 99.99 or 100.01 are refused", () => {
  for (const second of ["59.99", "60.01"])
    assert.deepEqual(
      milestoneProblems(
        current,
        [edit(1, "40", "2026-02-01"), edit(2, second, "2026-09-01")],
        period,
      ),
      { milestones: "PAYMENT_SPLIT_INVALID" },
    );
});

test("BR-A03: a share of zero is refused on its field", () => {
  const problems = milestoneProblems(
    current,
    [edit(1, "0", "2026-02-01"), edit(2, "100", "2026-09-01")],
    period,
  );
  assert.equal(
    problems["milestones.0.paymentPercent"],
    "PAYMENT_SPLIT_INVALID",
  );
});

test("BR-A04: due dates outside the period or decreasing are refused", () => {
  assert.deepEqual(
    milestoneProblems(
      current,
      [edit(1, "30", "2025-12-31"), edit(2, "70", "2027-01-01")],
      period,
    ),
    {
      "milestones.0.dueDate": "MILESTONE_DATES_INVALID",
      "milestones.1.dueDate": "MILESTONE_DATES_INVALID",
    },
  );
  // Sent out of order: the check follows the sequence, so the error names the later milestone.
  assert.deepEqual(
    milestoneProblems(
      current,
      [edit(2, "70", "2026-02-01"), edit(1, "30", "2026-05-01")],
      period,
    ),
    { "milestones.0.dueDate": "MILESTONE_DATES_INVALID" },
  );
});

test("the workflow's sequences must be sent exactly once", () => {
  const invalid = { milestones: "MILESTONE_EDIT_INVALID" };
  assert.deepEqual(
    milestoneProblems(current, [edit(1, "100", "2026-02-01")], period),
    invalid,
  );
  assert.deepEqual(
    milestoneProblems(
      current,
      [edit(1, "50", "2026-02-01"), edit(1, "50", "2026-03-01")],
      period,
    ),
    invalid,
  );
  assert.deepEqual(
    milestoneProblems(
      current,
      [edit(1, "50", "2026-02-01"), edit(3, "50", "2026-03-01")],
      period,
    ),
    invalid,
  );
});

test("amounts are recomputed and always total the value", () => {
  const result = applyMilestoneEdits(
    current,
    [edit(1, "33.33", "2026-02-01"), edit(2, "66.67", "2026-09-01")],
    "1000010000",
  );
  assert.deepEqual(
    result.map((row) => [row.paymentPercent, row.plannedVnd]),
    [
      ["33.33", "333303333"],
      ["66.67", "666706667"],
    ],
  );
  assert.ok(result.every((row) => row.source === "EDITED"));
});

test("an unchanged milestone keeps its source and fields left out are kept", () => {
  const result = applyMilestoneEdits(
    current,
    [
      edit(1, "30.00", "2026-03-01"),
      { ...edit(2, "70", "2026-09-01"), latePenalty: false },
    ],
    "1000000000",
  );
  assert.equal(result[0].source, "WORKFLOW");
  assert.equal(result[1].source, "EDITED");
  assert.equal(result[1].latePenalty, false);
  assert.deepEqual(result[1].eventTypes, ["DELIVERY"]);
});
