// The contract's part of the signed package (contracts/package.ts, TV2_GOI_HOP_DONG.md): fields
// renamed to the package, approval roles by policy, penalty copied down, members split by duty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toPackageTerms } from "../dist/contracts/package.js";

const milestone = (sequence, paymentPercent, plannedVnd, more = {}) => ({
  sequence,
  type: `STAGE_${sequence}`,
  name: `Stage ${sequence}`,
  paymentPercent,
  plannedVnd,
  dueDate: `2027-0${sequence}-01`,
  eventTypes: ["DELIVERY"],
  latePenalty: true,
  approval: "CONTRACT",
  source: "WORKFLOW",
  ...more,
});
const row = (more = {}) => ({
  id: "B010-2026-0001",
  code: "B010-2026-0001",
  title: "Cung cấp máy tính",
  state: "AGREED",
  type: "GOODS_SUPPLY",
  organizationId: "B010",
  supplierId: "S015",
  valueVnd: "1234567890",
  startDate: "2026-12-01",
  endDate: "2027-06-30",
  approvalPolicy: "DUAL_APPROVAL",
  legalProfile: "COMMERCIAL",
  graceDays: 5,
  penaltyRatePct: "0.10",
  maxPenaltyPct: "8.00",
  paymentTermDays: 30,
  latePaymentRatePct: "10.00",
  // Stored out of order: the package lists them by sequence.
  milestones: [
    milestone(2, "70.00", "864197523", {
      approval: "NONE",
      latePenalty: false,
    }),
    milestone(1, "30.00", "370370367"),
  ],
  members: [
    {
      userId: "u-owner",
      party: "BUYER",
      role: "CONTRACT_OWNER",
      duties: [{ sequence: 1, duty: "APPROVER" }],
    },
    {
      userId: "u-supplier",
      party: "SUPPLIER",
      duties: [
        { sequence: 2, duty: "EXECUTOR" },
        { sequence: 1, duty: "EXECUTOR" },
      ],
      eventTypes: ["DELIVERY"],
    },
    { userId: "u-legal", party: "BUYER", duties: [] },
  ],
  ...more,
});

test("the contract and the parties in the package's names", () => {
  const terms = toPackageTerms(row());
  assert.deepEqual(terms.contract, {
    id: "B010-2026-0001",
    code: "B010-2026-0001",
    title: "Cung cấp máy tính",
    type: "GOODS_SUPPLY",
    valueVnd: "1234567890",
    start: "2026-12-01",
    end: "2027-06-30",
    approvalPolicy: "DUAL_APPROVAL",
    legalProfile: "COMMERCIAL",
    paymentTermDays: 30,
    latePaymentRatePct: "10.00",
  });
  assert.deepEqual(terms.parties, {
    buyer: { id: "B010" },
    supplier: { id: "S015" },
  });
  assert.equal("document" in terms, false, "signing fills the rest");
});

test("milestones by sequence, amounts kept to the đồng and adding up to the value", () => {
  const { contract, milestones } = toPackageTerms(row());
  assert.deepEqual(
    milestones.map((m) => [m.sequence, m.percent, m.plannedVnd, m.due]),
    [
      [1, "30.00", "370370367", "2027-01-01"],
      [2, "70.00", "864197523", "2027-02-01"],
    ],
  );
  const total = milestones.reduce((sum, m) => sum + BigInt(m.plannedVnd), 0n);
  assert.equal(String(total), contract.valueVnd);
  assert.equal(milestones[0].name, "Stage 1");
  assert.deepEqual(milestones[0].requiredEvents, ["DELIVERY"]);
});

test("the contract's late penalty is copied to every milestone, with its own flag", () => {
  const [first, second] = toPackageTerms(row()).milestones;
  for (const m of [first, second]) {
    assert.equal(m.graceDays, 5);
    assert.equal(m.penaltyRatePct, "0.10");
    assert.equal(m.maxPenaltyPct, "8.00");
  }
  assert.equal(first.latePenalty, true);
  assert.equal(second.latePenalty, false);
});

test("approval roles follow the policy; a milestone without approval has none", () => {
  const roles = (approvalPolicy) =>
    toPackageTerms(row({ approvalPolicy })).milestones.map(
      (m) => m.approvalRoles,
    );
  assert.deepEqual(roles("DUAL_APPROVAL"), [
    ["CONTRACT_OWNER", "SECONDARY_APPROVER"],
    [],
  ]);
  assert.deepEqual(roles("SINGLE_BUYER_APPROVAL")[0], ["CONTRACT_OWNER"]);
  assert.deepEqual(roles("FINANCE_PLUS_OWNER")[0], [
    "CONTRACT_OWNER",
    "FINANCE_APPROVER",
  ]);
  assert.deepEqual(roles("AUTO_IF_ALL_CONDITIONS")[0], []);
});

test("members: one entry per duty, documents on the executor, no duty is REPRESENTATIVE", () => {
  assert.deepEqual(toPackageTerms(row()).members, [
    { userId: "u-owner", side: "BUYER", duty: "APPROVER", milestones: [1] },
    {
      userId: "u-supplier",
      side: "SUPPLIER",
      duty: "EXECUTOR",
      milestones: [1, 2],
      eventTypes: ["DELIVERY"],
    },
    { userId: "u-legal", side: "BUYER", duty: "REPRESENTATIVE" },
  ]);
});

test("a member both executing and approving gets two entries", () => {
  const members = [
    {
      userId: "u-pm",
      party: "BUYER",
      duties: [
        { sequence: 2, duty: "APPROVER" },
        { sequence: 1, duty: "EXECUTOR" },
      ],
      eventTypes: ["ACCEPTANCE"],
    },
  ];
  assert.deepEqual(toPackageTerms(row({ members })).members, [
    { userId: "u-pm", side: "BUYER", duty: "APPROVER", milestones: [2] },
    {
      userId: "u-pm",
      side: "BUYER",
      duty: "EXECUTOR",
      milestones: [1],
      eventTypes: ["ACCEPTANCE"],
    },
  ]);
});

test("an older row without legal profile or payment terms still packs", () => {
  const terms = toPackageTerms(
    row({
      legalProfile: undefined,
      paymentTermDays: undefined,
      latePaymentRatePct: undefined,
    }),
  );
  assert.equal(terms.contract.legalProfile, "COMMERCIAL");
  assert.equal(terms.contract.paymentTermDays, null);
  assert.equal(terms.contract.latePaymentRatePct, null);
});
