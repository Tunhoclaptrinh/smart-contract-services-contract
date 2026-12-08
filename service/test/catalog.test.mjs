// Contract types and milestone templates managed as data (TV2): /templates/contract-types, /templates/workflows.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signActorToken } from "../../packages/nest-common/dist/index.js";

/** A description that says what the type is: the catalogue refuses "d". */
const DESCRIPTION =
  "Bên bán lắp đặt và chạy thử thiết bị tại nơi bên mua chỉ định.";
const root = fileURLToPath(new URL("../..", import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), "contract-catalog-"));
const port = 4200 + Math.floor(Math.random() * 300);
const base = `http://127.0.0.1:${port}/api/v1`;
let child;

/** Starts the service on the shared throwaway storage and waits for /health. */
async function start() {
  child = spawn(process.execPath, ["service/dist/main.js"], {
    cwd: root,
    env: {
      ...process.env,
      STORAGE_DRIVER: "file",
      DATA_DIR: dataDir,
      API_PORT: String(port),
      NODE_ENV: "development",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i++) {
    const ok = await fetch(`${base}/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error("contract did not start");
}
async function stop() {
  if (!child) return;
  const exited = new Promise((done) => child.once("exit", done));
  child.kill();
  await exited;
  child = undefined;
}
before(start);
after(async () => {
  await stop();
  rmSync(dataDir, { recursive: true, force: true });
});

const actor = (id, role, organizationId = "OPS") =>
  signActorToken({
    id,
    email: `${id}@example.test`,
    displayName: id,
    role,
    organizationId,
    roleChipOrganization: organizationId,
    partyId: null,
    title: "",
    permissions: [],
  });
const admin = actor("u-admin", "SYSTEM_ADMIN");
const owner = actor("u-owner", "CONTRACT_OWNER", "B010");
const call = (method, path, token, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body && { "content-type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
const json = async (res) => (await res.json()).data;
const stage = (
  sequence,
  type,
  paymentPercent,
  offsetDays,
  events = "ACCEPTANCE",
) => ({
  sequence,
  type,
  name: `Stage ${sequence}`,
  paymentPercent,
  eventTypes: events.split(";"),
  latePenalty: sequence > 1,
  offsetDays,
});
const draft = (overrides = {}) => ({
  templateId: "BUYER_FIRST",
  templateVersion: 1,
  title: "Catalog draft",
  type: "GOODS_SUPPLY",
  supplierId: "S015",
  supplierName: "Phú Minh Technology JSC",
  valueVnd: "1000000000",
  startDate: "2026-12-01",
  endDate: "2027-06-30",
  ...overrides,
});

test("the four Data Pack types are seeded with their rule set and default workflow", async () => {
  const res = await call("GET", "/templates/contract-types", owner);
  assert.equal(res.status, 200);
  const { contractTypes } = await json(res);
  assert.deepEqual(
    contractTypes.map((t) => t.code),
    ["GOODS_SUPPLY", "MAINTENANCE", "SERVICES", "SOFTWARE_IMPLEMENTATION"],
  );
  const goods = contractTypes.find((t) => t.code === "GOODS_SUPPLY");
  assert.equal(goods.ruleSetId, "R_GOODS_STD");
  assert.equal(goods.defaultWorkflowId, "WF_GOODS_4STAGE");
  assert.equal(goods.workflowCount, 2);

  const { ruleSets } = await json(
    await call("GET", "/templates/rule-sets", owner),
  );
  assert.deepEqual(
    ruleSets.find((r) => r.ruleSetId === "R_GOODS_STD").milestoneTypes,
    // "Mốc khác" (OTHER) comes with every rule set.
    ["ACCEPTANCE", "DELIVERY", "OTHER", "SIGNING", "WARRANTY"],
  );
  // What a ticked milestone starts with, in contract order, from the Data Pack workflow.
  const goodsDefaults = ruleSets.find(
    (r) => r.ruleSetId === "R_GOODS_STD",
  ).milestones;
  assert.deepEqual(
    goodsDefaults.map((m) => m.type),
    ["SIGNING", "DELIVERY", "ACCEPTANCE", "WARRANTY", "OTHER"],
  );
  const delivery = goodsDefaults.find((m) => m.type === "DELIVERY");
  assert.ok(delivery.eventTypes.includes("DELIVERY"));
  assert.equal(typeof delivery.latePenalty, "boolean");
});

test("a draft is cut from the workflow the drafter picks, else the type's default", async () => {
  const standard = await json(await call("POST", "/contracts", owner, draft()));
  assert.equal(standard.workflowTemplate, "WF_GOODS_4STAGE");
  assert.equal(standard.milestones.length, 4);

  const short = await json(
    await call(
      "POST",
      "/contracts",
      owner,
      draft({ workflowId: "WF_GOODS_2STAGE" }),
    ),
  );
  assert.equal(short.workflowTemplate, "WF_GOODS_2STAGE");
  assert.equal(short.milestones.length, 2);

  // Another workflow on the open draft cuts the milestones again.
  const switched = await json(
    await call("PATCH", `/contracts/${standard.id}`, owner, {
      version: standard.version,
      workflowId: "WF_GOODS_2STAGE",
    }),
  );
  assert.equal(switched.workflowTemplate, "WF_GOODS_2STAGE");
  assert.equal(switched.milestones.length, 2);

  const wrong = await call(
    "POST",
    "/contracts",
    owner,
    draft({ workflowId: "WF_SERVICE_4STAGE" }),
  );
  assert.equal(wrong.status, 422);
  assert.match(JSON.stringify(await wrong.json()), /INVALID_OPTION/);
});

test("the administrator adds a type and its workflow; drafters then use the type", async () => {
  const created = await call("POST", "/templates/contract-types", admin, {
    description: DESCRIPTION,
    code: "EQUIPMENT_LEASE",
    name: "Thuê thiết bị",
    ruleSetId: "R_GOODS_STD",
  });
  assert.equal(
    created.status,
    201,
    JSON.stringify(await created.clone().json()),
  );
  const type = await json(created);
  assert.equal(type.ruleSetVersion, "1.0.0", "the known release is pinned");
  assert.equal(type.defaultWorkflowId, null);

  // No workflow yet: a draft of the type has nothing to cut milestones from.
  const early = await call(
    "POST",
    "/contracts",
    owner,
    draft({ type: "EQUIPMENT_LEASE" }),
  );
  assert.equal(early.status, 409);
  assert.equal((await early.json()).code, "WORKFLOW_UNAVAILABLE");

  const workflow = await call("POST", "/templates/workflows", admin, {
    id: "WF_LEASE_3STAGE",
    name: "Thuê thiết bị: 3 giai đoạn",
    contractType: "EQUIPMENT_LEASE",
    stages: [
      stage(1, "SIGNING", "20", 5, "CONTRACT_SIGNED"),
      stage(2, "DELIVERY", "50.5", 30, "DELIVERY;INVOICE"),
      stage(3, "ACCEPTANCE", "29.50", 60),
    ],
  });
  assert.equal(
    workflow.status,
    201,
    JSON.stringify(await workflow.clone().json()),
  );
  const saved = await json(workflow);
  assert.equal(saved.ruleSetId, "R_GOODS_STD");
  assert.equal(saved.stages[1].paymentPercent, "50.50");

  const made = await json(
    await call("POST", "/contracts", owner, draft({ type: "EQUIPMENT_LEASE" })),
  );
  assert.equal(made.workflowTemplate, "WF_LEASE_3STAGE");
  assert.equal(made.milestones.length, 3);
});

test("stages are checked: total 100, types the rule set scores, no going back in time", async () => {
  const bad = await call("POST", "/templates/workflows", admin, {
    id: "WF_GOODS_BAD",
    name: "Bad",
    contractType: "GOODS_SUPPLY",
    stages: [
      stage(1, "SIGNING", "30", 20, "CONTRACT_SIGNED"),
      stage(2, "INSTALLATION", "30", 10),
    ],
  });
  assert.equal(bad.status, 422);
  const text = JSON.stringify(await bad.json());
  assert.match(text, /PAYMENT_PERCENT_TOTAL/);
  assert.match(text, /MILESTONE_TYPE_NOT_IN_RULE_SET/);
  assert.match(text, /DUE_DATE_ORDER/);
});

test("only the administrator writes; versions guard edits; the default stays active", async () => {
  const denied = await call("POST", "/templates/contract-types", owner, {
    description: DESCRIPTION,
    code: "X_TYPE",
    name: "X",
    ruleSetId: "R_GOODS_STD",
  });
  assert.equal(denied.status, 403);

  const taken = await call("POST", "/templates/contract-types", admin, {
    description: DESCRIPTION,
    code: "GOODS_SUPPLY",
    name: "Again",
    ruleSetId: "R_GOODS_STD",
  });
  assert.equal(taken.status, 409);

  const stale = await call(
    "PATCH",
    "/templates/contract-types/SERVICES",
    admin,
    {
      version: 99,
      name: "Dịch vụ mới",
    },
  );
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");

  const inUse = await call(
    "PATCH",
    "/templates/contract-types/SERVICES",
    admin,
    {
      version: 1,
      ruleSetId: "R_GOODS_STD",
    },
  );
  assert.equal(inUse.status, 422);
  assert.match(JSON.stringify(await inUse.json()), /RULE_SET_IN_USE/);

  const moved = await json(
    await call("PATCH", "/templates/contract-types/SERVICES", admin, {
      version: 1,
      defaultWorkflowId: "WF_SERVICE_3STAGE",
    }),
  );
  assert.equal(moved.defaultWorkflowId, "WF_SERVICE_3STAGE");

  const retire = await call(
    "PATCH",
    "/templates/workflows/WF_SERVICE_3STAGE",
    admin,
    {
      version: 1,
      active: false,
    },
  );
  assert.equal(retire.status, 422);
  assert.match(JSON.stringify(await retire.json()), /WORKFLOW_IS_DEFAULT/);

  // A retired type is no longer offered, nor accepted on a new draft.
  await call("PATCH", "/templates/contract-types/MAINTENANCE", admin, {
    version: 1,
    active: false,
  });
  const { contractTypes } = await json(
    await call("GET", "/templates/contract-types", owner),
  );
  assert.ok(!contractTypes.some((t) => t.code === "MAINTENANCE"));
  const refused = await call(
    "POST",
    "/contracts",
    owner,
    draft({ type: "MAINTENANCE" }),
  );
  assert.equal(refused.status, 422);
});

test("an administrator adds a milestone type to a rule set, and a workflow may then use it", async () => {
  const before = await json(
    await call(
      "GET",
      "/templates/milestone-types?ruleSetId=R_GOODS_STD",
      owner,
    ),
  );
  assert.deepEqual(
    before.milestoneTypes.map((m) => [m.type, m.name]),
    [
      ["SIGNING", "Ký hợp đồng"],
      ["DELIVERY", "Giao hàng"],
      ["ACCEPTANCE", "Nghiệm thu"],
      ["WARRANTY", "Bảo hành"],
      ["OTHER", "Mốc khác"],
    ],
  );

  const refused = await call("POST", "/templates/workflows", admin, {
    id: "WF_GOODS_INSTALL",
    name: "Giao và lắp đặt",
    contractType: "GOODS_SUPPLY",
    stages: [
      stage(1, "SIGNING", "30", 5, "CONTRACT_SIGNED"),
      stage(2, "INSTALLATION", "70", 40),
    ],
  });
  assert.equal(refused.status, 422);

  const created = await call("POST", "/templates/milestone-types", admin, {
    description: DESCRIPTION,
    type: "INSTALLATION",
    ruleSetId: "R_GOODS_STD",
    name: "Lắp đặt",
    eventTypes: ["ACCEPTANCE"],
    latePenalty: true,
    offsetDays: 40,
  });
  assert.equal(created.status, 201);
  assert.equal((await json(created)).id, "R_GOODS_STD:INSTALLATION");
  const taken = await call("POST", "/templates/milestone-types", admin, {
    description: DESCRIPTION,
    type: "INSTALLATION",
    ruleSetId: "R_GOODS_STD",
    name: "Lặp",
    eventTypes: ["ACCEPTANCE"],
    latePenalty: true,
    offsetDays: 40,
  });
  assert.equal(taken.status, 409);
  const unknownSet = await call("POST", "/templates/milestone-types", admin, {
    description: DESCRIPTION,
    type: "INSTALLATION",
    ruleSetId: "R_NOPE",
    name: "Lắp đặt",
    eventTypes: ["ACCEPTANCE"],
    latePenalty: true,
    offsetDays: 40,
  });
  assert.equal(unknownSet.status, 422);
  const drafter = await call("POST", "/templates/milestone-types", owner, {
    description: DESCRIPTION,
    type: "OTHER_STEP",
    ruleSetId: "R_GOODS_STD",
    name: "Khác",
    eventTypes: ["ACCEPTANCE"],
    latePenalty: true,
    offsetDays: 40,
  });
  assert.equal(drafter.status, 403);

  const { ruleSets } = await json(
    await call("GET", "/templates/rule-sets", owner),
  );
  const goods = ruleSets.find((r) => r.ruleSetId === "R_GOODS_STD");
  assert.ok(goods.milestoneTypes.includes("INSTALLATION"));
  assert.equal(
    goods.milestones.find((m) => m.type === "INSTALLATION").name,
    "Lắp đặt",
  );

  const accepted = await call("POST", "/templates/workflows", admin, {
    id: "WF_GOODS_INSTALL",
    name: "Giao và lắp đặt",
    contractType: "GOODS_SUPPLY",
    stages: [
      stage(1, "SIGNING", "30", 5, "CONTRACT_SIGNED"),
      stage(2, "INSTALLATION", "70", 40),
    ],
  });
  assert.equal(accepted.status, 201);

  // In use by an active workflow: it cannot be retired.
  const inUse = await call(
    "PATCH",
    "/templates/milestone-types/R_GOODS_STD:INSTALLATION",
    admin,
    { version: 1, active: false },
  );
  assert.equal(inUse.status, 422);
  const renamed = await call(
    "PATCH",
    "/templates/milestone-types/R_GOODS_STD:INSTALLATION",
    admin,
    { version: 1, name: "Lắp đặt và chạy thử" },
  );
  assert.equal(renamed.status, 200);
  assert.equal((await json(renamed)).version, 2);
});

test("an administrator adds a document type with its party; stages may then ask for it", async () => {
  const before = await json(
    await call("GET", "/templates/evidence-types", owner),
  );
  assert.equal(before.evidenceTypes.length, 11);
  assert.deepEqual(
    before.evidenceTypes.find((e) => e.type === "ACCEPTANCE"),
    {
      ...before.evidenceTypes.find((e) => e.type === "ACCEPTANCE"),
      name: "Biên bản nghiệm thu",
      side: "BUYER",
      origin: "SEED",
    },
  );

  const refused = await call("POST", "/templates/milestone-types", admin, {
    description: DESCRIPTION,
    type: "SITE_CHECK",
    ruleSetId: "R_GOODS_STD",
    name: "Kiểm tra hiện trường",
    eventTypes: ["SITE_REPORT"],
    latePenalty: false,
    offsetDays: 35,
  });
  assert.equal(refused.status, 422);

  const drafter = await call("POST", "/templates/evidence-types", owner, {
    type: "SITE_REPORT",
    name: "Biên bản hiện trường",
    side: "SUPPLIER",
  });
  assert.equal(drafter.status, 403);
  const created = await call("POST", "/templates/evidence-types", admin, {
    type: "SITE_REPORT",
    name: "Biên bản hiện trường",
    side: "SUPPLIER",
  });
  assert.equal(created.status, 201);
  assert.equal((await json(created)).origin, "APP");
  const taken = await call("POST", "/templates/evidence-types", admin, {
    type: "SITE_REPORT",
    name: "Lặp",
    side: "BUYER",
  });
  assert.equal(taken.status, 409);
  const noSide = await call("POST", "/templates/evidence-types", admin, {
    type: "SITE_PHOTO",
    name: "Ảnh hiện trường",
  });
  assert.equal(noSide.status, 400);

  const type = await call("POST", "/templates/milestone-types", admin, {
    description: DESCRIPTION,
    type: "SITE_CHECK",
    ruleSetId: "R_GOODS_STD",
    name: "Kiểm tra hiện trường",
    eventTypes: ["SITE_REPORT"],
    latePenalty: false,
    offsetDays: 35,
  });
  assert.equal(type.status, 201);

  // In use by an active milestone type: it may be renamed, not retired.
  const inUse = await call(
    "PATCH",
    "/templates/evidence-types/SITE_REPORT",
    admin,
    {
      version: 1,
      active: false,
    },
  );
  assert.equal(inUse.status, 422);
  assert.match(JSON.stringify(await inUse.json()), /EVIDENCE_TYPE_IN_USE/);
  const renamed = await call(
    "PATCH",
    "/templates/evidence-types/SITE_REPORT",
    admin,
    {
      version: 1,
      name: "Biên bản kiểm tra hiện trường",
    },
  );
  assert.equal(renamed.status, 200);
  assert.equal((await json(renamed)).version, 2);

  const hidden = await call(
    "GET",
    "/templates/evidence-types?includeInactive=true",
    owner,
  );
  assert.equal(hidden.status, 403);
  // Retire the type so later tests see the catalogue as seeded.
  const typeRow = await json(type);
  await call("PATCH", `/templates/milestone-types/${typeRow.id}`, admin, {
    version: typeRow.version,
    active: false,
  });
  const retired = await call(
    "PATCH",
    "/templates/evidence-types/SITE_REPORT",
    admin,
    {
      version: 2,
      active: false,
    },
  );
  assert.equal(retired.status, 200);
  const after = await json(
    await call("GET", "/templates/evidence-types", owner),
  );
  assert.equal(after.evidenceTypes.length, 11);
});

test("refuses a name or description that says nothing (the reader matches contracts by them)", async () => {
  const bare = await call("POST", "/templates/milestone-types", admin, {
    type: "BARE_STEP",
    ruleSetId: "R_GOODS_STD",
    name: "d",
    description: "d",
    eventTypes: ["ACCEPTANCE"],
    latePenalty: false,
    offsetDays: 10,
  });
  assert.equal(bare.status, 400);
  const text = JSON.stringify(await bare.json());
  assert.match(text, /name/);
  assert.match(text, /description/);
  const noDescription = await call("POST", "/templates/contract-types", admin, {
    code: "BARE_TYPE",
    name: "Thuê kho",
    ruleSetId: "R_GOODS_STD",
  });
  assert.equal(noDescription.status, 400);
  // The seed types say what they cover.
  const { contractTypes } = await json(
    await call("GET", "/templates/contract-types", owner),
  );
  assert.match(
    contractTypes.find((row) => row.code === "SERVICES").description,
    /thiết kế, thi công/,
  );
});

test("a catalogue row's history shows the fields each write changed", async () => {
  const types = await json(
    await call("GET", "/templates/contract-types?includeInactive=true", admin),
  );
  const services = types.contractTypes.find((t) => t.code === "SERVICES");
  const res = await call("PATCH", "/templates/contract-types/SERVICES", admin, {
    version: services.version,
    name: "Dịch vụ (đổi tên)",
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));

  const { entries } = await json(
    await call("GET", "/templates/contract-types/SERVICES/history", admin),
  );
  const [latest] = entries;
  assert.equal(latest.action, "UPDATE");
  assert.deepEqual(
    latest.changes.find((c) => c.field === "name"),
    { field: "name", before: services.name, after: "Dịch vụ (đổi tên)" },
  );

  const evidence = await call(
    "GET",
    "/templates/evidence-types/NOPE/history",
    admin,
  );
  assert.equal(evidence.status, 404);
  const forbidden = await call(
    "GET",
    "/templates/workflows/ANY/history",
    owner,
  );
  assert.equal(forbidden.status, 403);
});

test("a catalogue row is deleted only when made here and nothing uses it", async () => {
  const evidence = await call("POST", "/templates/evidence-types", admin, {
    type: "TEST_CERT",
    name: "Chứng nhận thử nghiệm",
    side: "SUPPLIER",
  });
  assert.equal(
    evidence.status,
    201,
    JSON.stringify(await evidence.clone().json()),
  );
  const milestone = await call("POST", "/templates/milestone-types", admin, {
    description: DESCRIPTION,
    type: "TEST_RUN",
    ruleSetId: "R_GOODS_STD",
    name: "Chạy thử",
    eventTypes: ["TEST_CERT"],
    latePenalty: false,
    offsetDays: 50,
  });
  assert.equal(
    milestone.status,
    201,
    JSON.stringify(await milestone.clone().json()),
  );
  const workflow = await call("POST", "/templates/workflows", admin, {
    id: "WF_GOODS_TEST_RUN",
    name: "Giao, chạy thử",
    contractType: "GOODS_SUPPLY",
    stages: [
      stage(1, "SIGNING", "30", 5, "CONTRACT_SIGNED"),
      stage(2, "TEST_RUN", "70", 50, "TEST_CERT"),
    ],
  });
  assert.equal(
    workflow.status,
    201,
    JSON.stringify(await workflow.clone().json()),
  );

  const code = async (res) => [res.status, (await res.json()).code];
  // Used: the document by the milestone type and the stage, the milestone type by the stage.
  assert.deepEqual(
    await code(
      await call("DELETE", "/templates/evidence-types/TEST_CERT", admin),
    ),
    [409, "STILL_IN_USE"],
  );
  assert.deepEqual(
    await code(
      await call(
        "DELETE",
        "/templates/milestone-types/R_GOODS_STD:TEST_RUN",
        admin,
      ),
    ),
    [409, "STILL_IN_USE"],
  );
  // Seed rows are retired, never deleted.
  assert.deepEqual(
    await code(
      await call("DELETE", "/templates/evidence-types/INVOICE", admin),
    ),
    [409, "SEED_NOT_DELETABLE"],
  );
  assert.deepEqual(
    await code(
      await call("DELETE", "/templates/workflows/WF_GOODS_2STAGE", admin),
    ),
    [409, "SEED_NOT_DELETABLE"],
  );
  assert.equal(
    (await call("DELETE", "/templates/workflows/WF_GOODS_TEST_RUN", owner))
      .status,
    403,
  );

  // Unused once the workflow goes: workflow, then milestone type, then document.
  for (const path of [
    "/templates/workflows/WF_GOODS_TEST_RUN",
    "/templates/milestone-types/R_GOODS_STD:TEST_RUN",
    "/templates/evidence-types/TEST_CERT",
  ])
    assert.equal((await call("DELETE", path, admin)).status, 204, path);
  const left = await json(
    await call("GET", "/templates/evidence-types?includeInactive=true", admin),
  );
  assert.ok(!left.evidenceTypes.some((e) => e.type === "TEST_CERT"));
});

test("an edit cannot empty a field with null", async () => {
  const { milestoneTypes } = await json(
    await call(
      "GET",
      "/templates/milestone-types?ruleSetId=R_GOODS_STD",
      admin,
    ),
  );
  const signing = milestoneTypes.find((m) => m.type === "SIGNING");
  const res = await call(
    "PATCH",
    `/templates/milestone-types/${signing.id}`,
    admin,
    { version: signing.version, name: null, eventTypes: null },
  );
  assert.equal(res.status, 400, JSON.stringify(await res.clone().json()));
  const fields = [
    ...new Set((await res.json()).errors.map((e) => e.field)),
  ].sort();
  assert.deepEqual(fields, ["eventTypes", "name"]);
});

test("the administrator sets which approval policies each contract value may choose", async () => {
  const ALL = [
    "AUTO_IF_ALL_CONDITIONS",
    "SINGLE_BUYER_APPROVAL",
    "DUAL_APPROVAL",
    "FINANCE_PLUS_OWNER",
  ];
  const TWO = ["DUAL_APPROVAL", "FINANCE_PLUS_OWNER"];
  // Drafting reads the tiers; before any edit: anything up to 1 billion, two approvers above.
  const read = await json(
    await call("GET", "/templates/approval-tiers", owner),
  );
  assert.deepEqual(read.tiers, [
    { aboveVnd: "0", policies: ALL },
    { aboveVnd: "1000000000", policies: TWO },
  ]);
  const put = (token, tiers, version = read.version) =>
    call("PUT", "/templates/approval-tiers", token, { tiers, version });
  const tiers = [
    { aboveVnd: "0", policies: ALL },
    { aboveVnd: "500000000", policies: ["SINGLE_BUYER_APPROVAL", ...TWO] },
    { aboveVnd: "2000000000", policies: TWO },
  ];

  assert.equal((await put(owner, tiers)).status, 403);
  const codes = async (res) => {
    assert.equal(res.status, 422);
    return (await res.json()).errors;
  };
  assert.deepEqual(await codes(await put(admin, tiers.slice(1))), [
    { field: "tiers", code: "TIER_ZERO_MISSING" },
  ]);
  assert.deepEqual(
    await codes(await put(admin, [tiers[0], tiers[2], { ...tiers[2] }])),
    [{ field: "tiers", code: "TIER_DUPLICATE" }],
  );
  // A bigger contract is never checked less than a smaller one.
  assert.deepEqual(
    await codes(
      await put(admin, [
        tiers[0],
        tiers[2],
        { aboveVnd: "3000000000", policies: ALL },
      ]),
    ),
    [{ field: "tiers.2.policies", code: "TIER_LOOSER_THAN_BELOW" }],
  );
  const empty = await put(admin, [{ aboveVnd: "0", policies: [] }]);
  assert.equal(empty.status, 400);
  assert.equal((await put(admin, tiers, read.version + 5)).status, 409);

  const saved = await put(admin, tiers);
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  assert.equal((await json(saved)).version, read.version + 1);

  // Drafts follow the new tiers.
  const create = (valueVnd, approvalPolicy) =>
    call("POST", "/contracts", owner, draft({ valueVnd, approvalPolicy }));
  const auto = await create("800000000", "AUTO_IF_ALL_CONDITIONS");
  assert.equal(auto.status, 422);
  assert.equal((await auto.json()).errors[0].code, "APPROVAL_POLICY_TOO_WEAK");
  assert.equal(
    (await create("800000000", "SINGLE_BUYER_APPROVAL")).status,
    201,
  );
  assert.equal(
    (await create("1500000000", "SINGLE_BUYER_APPROVAL")).status,
    201,
  );
  assert.equal(
    (await create("2500000000", "SINGLE_BUYER_APPROVAL")).status,
    422,
  );

  const { entries } = await json(
    await call("GET", "/templates/approval-tiers/history", admin),
  );
  assert.equal(entries[0].action, "UPDATE");
  assert.ok(entries[0].changes.some((c) => c.field === "tiers"));
  assert.equal(
    (await call("GET", "/templates/approval-tiers/history", owner)).status,
    403,
  );
  // Back to the defaults for whatever runs next on this storage.
  assert.equal((await put(admin, read.tiers, read.version + 1)).status, 200);
});
