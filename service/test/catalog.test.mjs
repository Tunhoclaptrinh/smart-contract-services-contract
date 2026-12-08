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
  // The company has none of its own: it follows the platform's (version 0 until it sets some).
  assert.equal(read.inherited, true);
  assert.equal(read.version, 0);
  const platform = await json(
    await call("GET", "/templates/approval-tiers", admin),
  );
  assert.equal(platform.id, "DEFAULT");
  assert.equal(platform.inherited, false);
  const put = (token, tiers, version = platform.version) =>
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
  assert.equal((await put(admin, tiers, platform.version + 5)).status, 409);

  const saved = await put(admin, tiers);
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  assert.equal((await json(saved)).version, platform.version + 1);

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
  assert.equal(
    (await put(admin, read.tiers, platform.version + 1)).status,
    200,
  );
});

const orgAdmin = actor("u-novaan-admin", "ORG_ADMIN", "B010");
const otherOwner = actor("u-other", "CONTRACT_OWNER", "B020");

test("a company's administrator sets its own approval tiers, then goes back to the platform's", async () => {
  const ALL = [
    "AUTO_IF_ALL_CONDITIONS",
    "SINGLE_BUYER_APPROVAL",
    "DUAL_APPROVAL",
    "FINANCE_PLUS_OWNER",
  ];
  const TWO = ["DUAL_APPROVAL", "FINANCE_PLUS_OWNER"];
  const mine = await json(
    await call("GET", "/templates/approval-tiers", orgAdmin),
  );
  assert.equal(mine.id, "B010");
  assert.equal(mine.inherited, true);
  assert.deepEqual(mine.default, mine.tiers);
  // Stricter for this company: two approvers above 100 million.
  const tiers = [
    { aboveVnd: "0", policies: ALL },
    { aboveVnd: "100000000", policies: TWO },
  ];
  const put = (version) =>
    call("PUT", "/templates/approval-tiers", orgAdmin, { tiers, version });
  assert.equal((await put(3)).status, 409);
  // A draft started before the change keeps the tiers it started with.
  const early = await json(
    await call(
      "POST",
      "/contracts",
      owner,
      draft({ valueVnd: "300000000", approvalPolicy: "SINGLE_BUYER_APPROVAL" }),
    ),
  );
  const saved = await put(0);
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  const own = await json(saved);
  assert.equal(own.inherited, false);
  assert.equal(own.version, 1);
  assert.deepEqual(own.tiers, tiers);

  // The company's drafts follow its tiers; another company keeps the platform's.
  const single = draft({
    valueVnd: "300000000",
    approvalPolicy: "SINGLE_BUYER_APPROVAL",
  });
  const kept = await call("PATCH", `/contracts/${early.id}`, owner, {
    version: early.version,
    title: "Started under the old tiers",
  });
  assert.equal(kept.status, 200, JSON.stringify(await kept.clone().json()));
  const refused = await call("POST", "/contracts", owner, single);
  assert.equal(refused.status, 422);
  assert.equal(
    (await refused.json()).errors[0].code,
    "APPROVAL_POLICY_TOO_WEAK",
  );
  const other = await json(
    await call("GET", "/templates/approval-tiers", otherOwner),
  );
  assert.equal(other.inherited, true);
  assert.equal(
    (await call("POST", "/contracts", otherOwner, single)).status,
    201,
  );
  // The platform's default stays untouched.
  const platform = await json(
    await call("GET", "/templates/approval-tiers", admin),
  );
  assert.notDeepEqual(platform.tiers, tiers);

  const { entries } = await json(
    await call("GET", "/templates/approval-tiers/history", orgAdmin),
  );
  assert.equal(entries[0].action, "CREATE");

  // Back to the platform's tiers; the platform itself has no default to go back to.
  const reset = await call("DELETE", "/templates/approval-tiers", orgAdmin);
  assert.equal(reset.status, 200);
  assert.equal((await json(reset)).inherited, true);
  const own409 = await call("DELETE", "/templates/approval-tiers", admin);
  assert.equal(own409.status, 409);
  assert.equal((await own409.json()).code, "SETTINGS_IS_DEFAULT");
  assert.equal((await call("POST", "/contracts", owner, single)).status, 201);
});

test("a company's playbook flags the terms of its drafts that miss the standard, for the buyer only", async () => {
  const read = await json(
    await call("GET", "/templates/term-standards", owner),
  );
  assert.equal(read.inherited, true);
  assert.deepEqual(read.standards[0], {
    field: "penaltyRatePct",
    standard: "0.10",
    fallback: "0.05",
  });
  const put = (token, standards, version) =>
    call("PUT", "/templates/term-standards", token, { standards, version });
  const standards = [
    {
      field: "penaltyRatePct",
      standard: "0.20",
      fallback: "0.10",
      note: "Hỏi pháp chế nếu nhà cung cấp đòi dưới 0,10 %.",
    },
    { field: "graceDays", standard: "2", fallback: null },
  ];
  assert.equal((await put(owner, standards, 0)).status, 403);
  // A fallback stricter than the standard never applies; one position per term.
  const stricter = await put(
    orgAdmin,
    [{ field: "graceDays", standard: "5", fallback: "2" }],
    0,
  );
  assert.equal(stricter.status, 422);
  assert.deepEqual((await stricter.json()).errors, [
    { field: "standards.0.fallback", code: "TERM_FALLBACK_STRICTER" },
  ]);
  const twice = await put(orgAdmin, [standards[0], standards[0]], 0);
  assert.equal(twice.status, 422);
  assert.equal((await twice.json()).errors[0].code, "TERM_DUPLICATE");
  const saved = await put(orgAdmin, standards, 0);
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  assert.equal((await json(saved)).inherited, false);

  // A draft: 0.15 %/day sits between the fallback and the standard; 4 grace days miss it outright.
  const created = await json(
    await call(
      "POST",
      "/contracts",
      owner,
      draft({
        valueVnd: "500000000",
        approvalPolicy: "SINGLE_BUYER_APPROVAL",
        penaltyRatePct: "0.15",
        maxPenaltyPct: "8",
        graceDays: 6,
      }),
    ),
  );
  const view = await json(await call("GET", `/contracts/${created.id}`, owner));
  assert.deepEqual(view.termWarnings, [
    {
      field: "penaltyRatePct",
      verdict: "REVIEW",
      actual: "0.15",
      op: "MIN",
      standard: "0.20",
      fallback: "0.10",
      note: "Hỏi pháp chế nếu nhà cung cấp đòi dưới 0,10 %.",
    },
    {
      field: "graceDays",
      verdict: "UNACCEPTABLE",
      actual: "6",
      op: "MAX",
      standard: "2",
      fallback: null,
    },
  ]);
  // Back to the platform's playbook.
  assert.equal(
    (await call("DELETE", "/templates/term-standards", orgAdmin)).status,
    200,
  );
  const again = await json(
    await call("GET", `/contracts/${created.id}`, owner),
  );
  assert.deepEqual(
    again.termWarnings.map((w) => w.field),
    ["graceDays"],
  );
});

test("a contract type may have its own playbook, else the company's general one applies", async () => {
  const path = (type) => `/templates/term-standards?type=${type}`;
  const general = await json(
    await call("GET", path("SOFTWARE_IMPLEMENTATION"), orgAdmin),
  );
  assert.equal(general.id, "B010:SOFTWARE_IMPLEMENTATION");
  assert.equal(general.type, "SOFTWARE_IMPLEMENTATION");
  assert.equal(general.inherited, true);
  assert.equal(general.version, 0);
  // Software projects pay later: a 10-day term is fine there, still unacceptable elsewhere.
  const saved = await call("PUT", path("SOFTWARE_IMPLEMENTATION"), orgAdmin, {
    version: 0,
    standards: [{ field: "paymentTermDays", standard: "10", fallback: "7" }],
  });
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  const own = await json(saved);
  assert.equal(own.inherited, false);
  assert.deepEqual(
    own.default.map((s) => s.field).includes("paymentTermDays"),
    true,
  );
  assert.deepEqual(own.customTypes, ["SOFTWARE_IMPLEMENTATION"]);
  const warn = async (type) => {
    const res = await call(
      "POST",
      "/contracts",
      owner,
      draft({ type, paymentTermDays: 10, latePaymentRatePct: "0.05" }),
    );
    assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
    const made = await json(res);
    const view = await json(await call("GET", `/contracts/${made.id}`, owner));
    return view.termWarnings.map((w) => w.field);
  };
  assert.deepEqual(await warn("SOFTWARE_IMPLEMENTATION"), []);
  assert.deepEqual(await warn("GOODS_SUPPLY"), ["paymentTermDays"]);
  // Each type keeps its own history; an unknown type is refused.
  const entries = await json(
    await call(
      "GET",
      "/templates/term-standards/history?type=SOFTWARE_IMPLEMENTATION",
      orgAdmin,
    ),
  );
  assert.equal(entries.entries[0].action, "CREATE");
  const unknown = await call("GET", path("NO_SUCH_TYPE"), orgAdmin);
  assert.equal(unknown.status, 422);
  assert.deepEqual((await unknown.json()).errors, [
    { field: "type", code: "INVALID_OPTION" },
  ]);
  // Back to the general playbook.
  const reset = await json(
    await call("DELETE", path("SOFTWARE_IMPLEMENTATION"), orgAdmin),
  );
  assert.equal(reset.inherited, true);
  assert.deepEqual(await warn("SOFTWARE_IMPLEMENTATION"), ["paymentTermDays"]);
});

test("a company's administrator keeps its own types, milestone types and workflows, unseen by others", async () => {
  // Its own contract type, on a rule set of the platform.
  const type = await call("POST", "/templates/contract-types", orgAdmin, {
    description: DESCRIPTION,
    code: "NOVA_SOLAR",
    name: "Lắp điện mặt trời Nova",
    ruleSetId: "R_GOODS_STD",
  });
  assert.equal(type.status, 201, JSON.stringify(await type.clone().json()));
  assert.equal((await json(type)).organizationId, "B010");
  // Its own milestone type, scored by the rule set's generic rules.
  const commissioning = await call(
    "POST",
    "/templates/milestone-types",
    orgAdmin,
    {
      ruleSetId: "R_GOODS_STD",
      type: "NOVA_COMMISSIONING",
      name: "Chạy thử hệ thống",
      description: "Hệ thống điện mặt trời được chạy thử và đo công suất.",
      eventTypes: ["ACCEPTANCE"],
      latePenalty: true,
      offsetDays: 50,
    },
  );
  assert.equal(
    commissioning.status,
    201,
    JSON.stringify(await commissioning.clone().json()),
  );
  // Its own workflow, copied from a shared one and adapted.
  const workflow = await call("POST", "/templates/workflows", orgAdmin, {
    id: "WF_NOVA_SOLAR",
    name: "Điện mặt trời: 3 giai đoạn",
    contractType: "NOVA_SOLAR",
    copiedFrom: "WF_GOODS_2STAGE",
    stages: [
      stage(1, "SIGNING", "20", 5, "CONTRACT_SIGNED"),
      stage(2, "DELIVERY", "50", 30, "DELIVERY;INVOICE"),
      stage(3, "NOVA_COMMISSIONING", "30", 50),
    ],
  });
  assert.equal(
    workflow.status,
    422,
    "a copy names a workflow of the same type",
  );
  const own = await call("POST", "/templates/workflows", orgAdmin, {
    id: "WF_NOVA_SOLAR",
    name: "Điện mặt trời: 3 giai đoạn",
    contractType: "NOVA_SOLAR",
    stages: [
      stage(1, "SIGNING", "20", 5, "CONTRACT_SIGNED"),
      stage(2, "DELIVERY", "50", 30, "DELIVERY;INVOICE"),
      stage(3, "NOVA_COMMISSIONING", "30", 50),
    ],
  });
  assert.equal(own.status, 201, JSON.stringify(await own.clone().json()));
  const copy = await call("POST", "/templates/workflows", orgAdmin, {
    id: "WF_NOVA_GOODS",
    name: "Hàng hoá: bản của Nova",
    contractType: "GOODS_SUPPLY",
    copiedFrom: "WF_GOODS_2STAGE",
    stages: [
      stage(1, "SIGNING", "30", 5, "CONTRACT_SIGNED"),
      stage(2, "ACCEPTANCE", "70", 40),
    ],
  });
  assert.equal(copy.status, 201, JSON.stringify(await copy.clone().json()));
  assert.equal((await json(copy)).copiedFrom, "WF_GOODS_2STAGE");

  // The company's drafter uses them; another company sees none of them.
  const made = await json(
    await call("POST", "/contracts", owner, draft({ type: "NOVA_SOLAR" })),
  );
  assert.equal(made.workflowTemplate, "WF_NOVA_SOLAR");
  assert.equal(made.milestones[2].type, "NOVA_COMMISSIONING");
  const codes = async (token, path, key, field) =>
    (await json(await call("GET", path, token)))[key].map((row) => row[field]);
  assert.ok(
    (
      await codes(owner, "/templates/contract-types", "contractTypes", "code")
    ).includes("NOVA_SOLAR"),
  );
  assert.ok(
    !(
      await codes(
        otherOwner,
        "/templates/contract-types",
        "contractTypes",
        "code",
      )
    ).includes("NOVA_SOLAR"),
  );
  assert.ok(
    !(
      await codes(
        otherOwner,
        "/templates/milestone-types?ruleSetId=R_GOODS_STD",
        "milestoneTypes",
        "type",
      )
    ).includes("NOVA_COMMISSIONING"),
  );
  assert.ok(
    !(await codes(otherOwner, "/templates", "workflows", "id")).includes(
      "WF_NOVA_GOODS",
    ),
  );
  const elsewhere = await call(
    "POST",
    "/contracts",
    otherOwner,
    draft({ type: "NOVA_SOLAR" }),
  );
  assert.equal(elsewhere.status, 422);

  // The company changes only its own rows: the shared ones stay the platform's.
  const shared = (
    await json(await call("GET", "/templates", orgAdmin))
  ).workflows.find((w) => w.id === "WF_GOODS_2STAGE");
  assert.equal(
    (
      await call("PATCH", "/templates/workflows/WF_GOODS_2STAGE", orgAdmin, {
        name: "Đổi tên",
        version: shared.version,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await call("PATCH", "/templates/contract-types/GOODS_SUPPLY", orgAdmin, {
        name: "Đổi tên",
        version: 1,
      })
    ).status,
    404,
  );
  const renamed = await call(
    "PATCH",
    "/templates/workflows/WF_NOVA_GOODS",
    orgAdmin,
    { name: "Hàng hoá Nova", version: 1 },
  );
  assert.equal(renamed.status, 200);
  // Document types stay the platform's.
  const document = await call("POST", "/templates/evidence-types", orgAdmin, {
    type: "NOVA_REPORT",
    name: "Biên bản Nova",
    side: "SUPPLIER",
  });
  assert.equal(document.status, 403);
  assert.equal((await document.json()).code, "EVIDENCE_TYPES_PLATFORM_ONLY");
  // Its history is its own: another company gets 404.
  assert.equal(
    (
      await call(
        "GET",
        "/templates/workflows/WF_NOVA_GOODS/history",
        actor("u-other-admin", "ORG_ADMIN", "B020"),
      )
    ).status,
    404,
  );
});
