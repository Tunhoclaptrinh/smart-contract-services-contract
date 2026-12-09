// The contract's part of the signed package (contracts/package.ts, TV2_GOI_HOP_DONG.md): fields
// renamed to the package, approval roles by policy, penalty copied down, members split by duty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalRolesOf, toPackageTerms } from "../dist/contracts/package.js";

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
  buyerName: "Nova An Business JSC",
  supplierName: "Phú Minh Technology JSC",
  ruleSetId: "R_GOODS_STD",
  ruleSetVersion: "1.0.0",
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
    autoReleaseAllowed: false,
  });
  assert.deepEqual(terms.parties, {
    buyer: { id: "B010", name: "Nova An Business JSC" },
    supplier: { id: "S015", name: "Phú Minh Technology JSC" },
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
  assert.equal("name" in milestones[0], false);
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

test("each milestone carries the terms the engine evaluates, derived from the contract", () => {
  const rows = (approvalPolicy) =>
    toPackageTerms(
      row({
        approvalPolicy,
        milestones: [
          milestone(1, "30.00", "370370367", {
            eventTypes: ["DELIVERY", "INVOICE"],
          }),
          milestone(2, "70.00", "864197523", { approval: "NONE" }),
        ],
      }),
    );
  const dual = rows("DUAL_APPROVAL");
  const [first, second] = dual.milestones;
  assert.equal(first.ruleScope, `${dual.ruleSet.id}:STAGE_1`);
  assert.equal(
    first.requiredCondition,
    "EVENT:DELIVERY AND EVENT:INVOICE AND APPROVAL_QUORUM:2 AND NO_OPEN_DISPUTE",
  );
  assert.equal(first.conditionLogic, "ALL");
  assert.equal(first.invoiceRequired, true);
  assert.equal(first.approvalRequired, true);
  assert.equal(first.approvalQuorum, 2);
  assert.equal(first.holdOnOpenDispute, true);
  // No approval and no invoice: neither is required, and the quorum is 0.
  assert.equal(second.requiredCondition, "EVENT:DELIVERY AND NO_OPEN_DISPUTE");
  assert.equal(second.invoiceRequired, false);
  assert.equal(second.approvalRequired, false);
  assert.equal(second.approvalQuorum, 0);
  assert.equal(dual.contract.autoReleaseAllowed, false);
  assert.equal(
    rows("AUTO_IF_ALL_CONDITIONS").contract.autoReleaseAllowed,
    true,
  );
  assert.equal(rows("SINGLE_BUYER_APPROVAL").milestones[0].approvalQuorum, 1);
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

// Pins current behaviour: a policy the table does not know gives no approval roles, like an
// automatic one (APPROVAL_ROLES ?? []); the draft's own checks refuse such a policy before here.
test("an unknown approval policy yields no approval roles", () => {
  assert.deepEqual(
    toPackageTerms(row({ approvalPolicy: "TRIPLE_APPROVAL" })).milestones.map(
      (m) => m.approvalRoles,
    ),
    [[], []],
  );
  assert.deepEqual(
    approvalRolesOf({ type: "DELIVERY" }, "TRIPLE_APPROVAL"),
    [],
  );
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
  assert.equal("paymentTermDays" in terms.contract, false);
  assert.equal("latePaymentRatePct" in terms.contract, false);
});

test("a complete signing package validates against the shared JSON schema without extra fields", async () => {
  const { readFileSync } = await import("node:fs");
  const { default: Ajv2020 } = await import("ajv/dist/2020.js");
  const { default: addFormats } = await import("ajv-formats");
  const schema = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/contracts/schemas/contract-package.v1.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const terms = toPackageTerms(row());
  const pkg = {
    schema: "SCW_CONTRACT_PACKAGE_V1",
    ...terms,
    document: {
      id: "document-1",
      sha256: "a".repeat(64),
      sealedAt: "2026-12-01T10:00:00Z",
    },
    signatures: [
      {
        step: 1,
        signerId: "u-owner",
        signedAt: "2026-12-01T10:00:00Z",
        level: "SIMULATED",
      },
    ],
  };
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  assert.equal(validate(pkg), true, JSON.stringify(validate.errors));
  // The shared schema allows extension properties; execution's DTO explicitly forbids them.
  function closeObjects(value) {
    if (!value || typeof value !== "object") return;
    if (value.type === "object") value.additionalProperties = false;
    for (const child of Object.values(value)) closeObjects(child);
  }
  const closed = structuredClone(schema);
  closeObjects(closed);
  const strict = new Ajv2020({ allErrors: true });
  addFormats(strict);
  const validateClosed = strict.compile(closed);
  assert.equal(
    validateClosed(pkg),
    true,
    JSON.stringify(validateClosed.errors),
  );
  for (const path of ["paymentTermDays", "latePaymentRatePct"]) {
    const bad = structuredClone(pkg);
    bad.contract[path] = path === "paymentTermDays" ? 30 : "10.00";
    assert.equal(validateClosed(bad), false, path);
  }
  const badMilestone = structuredClone(pkg);
  badMilestone.milestones[0].name = "Display only";
  assert.equal(validateClosed(badMilestone), false);
  assert.deepEqual(terms.ruleSet, { id: "R_GOODS_STD", version: "1.0.0" });
});

test("missing real party names or an unresolved rule release never produce invented values", () => {
  assert.throws(
    () => toPackageTerms(row({ supplierName: null })),
    /PARTY_NAME_UNAVAILABLE/,
  );
  assert.throws(
    () => toPackageTerms(row({ ruleSetId: undefined })),
    /RULE_SET_UNAVAILABLE/,
  );
});
