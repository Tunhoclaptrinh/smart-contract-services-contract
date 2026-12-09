// Hand edits of milestones (contracts/milestones.ts): BR-A03 split, BR-A04 dates, amounts recomputed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyMilestoneEdits,
  milestoneProblems,
} from "../dist/contracts/milestones.js";
import { approvalRolesOf } from "../dist/contracts/package.js";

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
  // The order sent is the new numbering: dates follow it, so a later one may not come first.
  assert.deepEqual(
    milestoneProblems(
      current,
      [edit(2, "70", "2026-05-01"), edit(1, "30", "2026-02-01")],
      period,
    ),
    { "milestones.1.dueDate": "MILESTONE_DATES_INVALID" },
  );
});

test("a kept milestone is sent at most once and must exist; at least one stays", () => {
  const invalid = { milestones: "MILESTONE_EDIT_INVALID" };
  // Leaving one out removes it.
  assert.deepEqual(
    milestoneProblems(current, [edit(1, "100", "2026-02-01")], period),
    {},
  );
  assert.deepEqual(milestoneProblems(current, [], period), invalid);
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
  ).milestones;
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
  ).milestones;
  assert.equal(result[0].source, "WORKFLOW");
  assert.equal(result[1].source, "EDITED");
  assert.equal(result[1].latePenalty, false);
  assert.deepEqual(result[1].eventTypes, ["DELIVERY"]);
});

test("a milestone is added from its type and one removed; numbers follow the order sent", () => {
  const defaults = (type) =>
    type === "INSTALLATION"
      ? {
          type,
          name: "Lắp đặt",
          eventTypes: ["ACCEPTANCE"],
          latePenalty: false,
        }
      : undefined;
  const edits = [
    edit(2, "60", "2026-04-01"),
    { type: "INSTALLATION", paymentPercent: "40", dueDate: "2026-06-01" },
  ];
  assert.deepEqual(milestoneProblems(current, edits, period), {});
  const { milestones, renumbered, removed } = applyMilestoneEdits(
    current,
    edits,
    "1000000000",
    defaults,
  );
  assert.deepEqual(
    milestones.map((m) => [m.sequence, m.type, m.name, m.source, m.plannedVnd]),
    [
      [1, "STAGE_2", "Stage 2", "EDITED", "600000000"],
      [2, "INSTALLATION", "Lắp đặt", "ADDED", "400000000"],
    ],
  );
  assert.deepEqual(milestones[1].eventTypes, ["ACCEPTANCE"]);
  assert.equal(milestones[1].latePenalty, false);
  assert.deepEqual([...renumbered], [[2, 1]]);
  assert.deepEqual(removed, [{ type: "STAGE_1", name: "Stage 1" }]);

  // Removing an added milestone again leaves no trace of it.
  const again = applyMilestoneEdits(
    milestones,
    [edit(1, "100", "2026-04-01")],
    "1000000000",
    defaults,
  );
  assert.deepEqual(again.removed, []);
});

const added = (count, paymentPercent) =>
  Array.from({ length: count }, () => ({
    type: "INSTALLATION",
    paymentPercent,
    dueDate: "2026-06-01",
  }));

// MAX_MILESTONES is 8: eight shares of 12.50 total 100 and pass, a ninth is refused as a whole.
test("eight milestones are accepted, a ninth is refused", () => {
  assert.deepEqual(milestoneProblems(current, added(8, "12.50"), period), {});
  assert.deepEqual(milestoneProblems(current, added(9, "10"), period), {
    milestones: "MILESTONE_EDIT_INVALID",
  });
});

// The total is still 100.00, so only the negative share itself is refused.
test("BR-A03: a negative share is refused on its field", () => {
  assert.deepEqual(
    milestoneProblems(
      current,
      [edit(1, "-5", "2026-02-01"), edit(2, "105", "2026-09-01")],
      period,
    ),
    { "milestones.0.paymentPercent": "PAYMENT_SPLIT_INVALID" },
  );
});

// 66.67% of 100 VND is 66.67: rounded down to 66, the last milestone takes the remaining 34.
test("BR-A03: recomputed amounts round down", () => {
  const result = applyMilestoneEdits(
    current,
    [edit(1, "66.67", "2026-03-01"), edit(2, "33.33", "2026-09-01")],
    "100",
  ).milestones;
  assert.deepEqual(
    result.map((row) => row.plannedVnd),
    ["66", "34"],
  );
});

test('a "Mốc khác" is approved by a person, whatever the policy says', () => {
  const custom = { type: "OTHER", approval: "NONE" };
  assert.deepEqual(approvalRolesOf(custom, "AUTO_IF_ALL_CONDITIONS"), [
    "CONTRACT_OWNER",
  ]);
  assert.deepEqual(approvalRolesOf(custom, "DUAL_APPROVAL"), [
    "CONTRACT_OWNER",
    "SECONDARY_APPROVER",
  ]);
  assert.deepEqual(
    approvalRolesOf({ type: "DELIVERY", approval: "NONE" }, "DUAL_APPROVAL"),
    [],
  );
  assert.deepEqual(
    approvalRolesOf({ type: "DELIVERY" }, "AUTO_IF_ALL_CONDITIONS"),
    [],
  );
});
