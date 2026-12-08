// POST and PATCH /templates over HTTP (template administration, CodeCash admin-contract-templates).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signActorToken } from "../../packages/nest-common/dist/index.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), "contract-template-admin-"));
const port = 3600 + Math.floor(Math.random() * 300);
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
const template = (overrides = {}) => ({
  code: "SERVICE_DUAL",
  name: "Dịch vụ, hai cấp duyệt",
  contractType: "SERVICES",
  approvalPolicy: "DUAL_APPROVAL",
  valueVnd: "500000000",
  graceDays: 3,
  penaltyRatePct: "0.2",
  maxPenaltyPct: "6",
  signerRoles: "SUPPLIER;CONTRACT_OWNER",
  ...overrides,
});

test("the administrator adds a template; drafters see it and its type's rule set is pinned", async () => {
  const res = await call("POST", "/templates", admin, template());
  assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
  const { data } = await res.json();
  assert.equal(data.id, "SERVICE_DUAL");
  assert.equal(data.version, 1);
  assert.equal(data.origin, "APP");
  assert.equal(data.ruleSetId, "R_SERVICE_STD");
  assert.equal(data.ruleSetVersion, "1.0.0");
  assert.equal(
    data.penaltyRatePct,
    "0.20",
    "percents stored with two decimals",
  );
  assert.equal(data.maxPenaltyPct, "6.00");

  const list = (await (await call("GET", "/templates", owner)).json()).data;
  assert.ok(list.contractTemplates.some((t) => t.id === "SERVICE_DUAL"));
});

test("company templates expose their owner on create, list and edit without crossing tenants", async () => {
  const company = actor("company-admin", "ORG_ADMIN", "B010");
  const outsider = actor("other-admin", "ORG_ADMIN", "B020");
  const created = await call(
    "POST",
    "/templates",
    company,
    template({ code: "COMPANY_TEMPLATE" }),
  );
  assert.equal(created.status, 201);
  assert.equal((await created.json()).data.organizationId, "B010");
  const own = (await (await call("GET", "/templates", company)).json()).data
    .contractTemplates;
  assert.equal(
    own.find((row) => row.id === "COMPANY_TEMPLATE").organizationId,
    "B010",
  );
  assert.equal(
    own.find((row) => row.id === "BUYER_FIRST").organizationId,
    "OPS",
  );
  const other = (await (await call("GET", "/templates", outsider)).json()).data
    .contractTemplates;
  assert.equal(
    other.some((row) => row.id === "COMPANY_TEMPLATE"),
    false,
  );
  const edited = await call("PATCH", "/templates/COMPANY_TEMPLATE", company, {
    version: 1,
    name: "Company updated template",
  });
  assert.equal(edited.status, 200);
  assert.equal((await edited.json()).data.organizationId, "B010");
  const denied = await call("PATCH", "/templates/COMPANY_TEMPLATE", outsider, {
    version: 2,
    name: "Not my template",
  });
  assert.equal(denied.status, 404);
  assert.equal((await denied.json()).code, "RECORD_NOT_FOUND");
});

test("a code already used is 409; a cap over the legal 8% is 422 (BR-A05)", async () => {
  const again = await call(
    "POST",
    "/templates",
    admin,
    template({ code: "BUYER_FIRST" }),
  );
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, "TEMPLATE_CODE_TAKEN");

  const cap = await call(
    "POST",
    "/templates",
    admin,
    template({ code: "OVER_CAP", maxPenaltyPct: "9" }),
  );
  assert.equal(cap.status, 422);
  assert.equal((await cap.json()).code, "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT");
});

test("malformed bodies are 400: whole VND, signer roles, unknown fields", async () => {
  for (const body of [
    template({ code: "BAD_1", valueVnd: "1000.5" }),
    template({ code: "BAD_2", signerRoles: "CONTRACT_OWNER;AUDITOR" }),
    { ...template({ code: "BAD_3" }), valueMillion: "1000" },
  ]) {
    const res = await call("POST", "/templates", admin, body);
    assert.equal(res.status, 400, body.code);
  }
});

test("a rule set of another type is 422 INVALID_OPTION", async () => {
  const res = await call(
    "POST",
    "/templates",
    admin,
    template({ code: "WRONG_RULES", ruleSetId: "R_GOODS_STD" }),
  );
  assert.equal(res.status, 422);
  assert.deepEqual((await res.json()).errors, [
    { field: "ruleSetId", code: "INVALID_OPTION" },
  ]);
});

test("PATCH edits at the version read; a retired template leaves the drafters' list", async () => {
  const stale = await call("PATCH", "/templates/SINGLE_SIGNER", admin, {
    version: 9,
    name: "Cũ",
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");

  const res = await call("PATCH", "/templates/SINGLE_SIGNER", admin, {
    version: 1,
    signerRoles: "CONTRACT_OWNER;FINANCE_APPROVER",
    active: false,
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const { data } = await res.json();
  assert.equal(data.version, 2);
  assert.equal(data.signerRoles, "CONTRACT_OWNER;FINANCE_APPROVER");

  const drafters = (await (await call("GET", "/templates", owner)).json()).data;
  assert.ok(!drafters.contractTemplates.some((t) => t.id === "SINGLE_SIGNER"));
  const all = (
    await (await call("GET", "/templates?includeInactive=true", admin)).json()
  ).data;
  assert.equal(
    all.contractTemplates.find((t) => t.id === "SINGLE_SIGNER").active,
    false,
  );
});

test("a new type moves the template to that type's rule set; an unknown template is 404", async () => {
  const res = await call("PATCH", "/templates/THREE_PARTY", admin, {
    version: 1,
    contractType: "MAINTENANCE",
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.ruleSetId, "R_MAINTENANCE_STD");

  const missing = await call("PATCH", "/templates/NOPE", admin, { version: 1 });
  assert.equal(missing.status, 404);
});

test("only the administrator writes templates or lists the retired ones", async () => {
  assert.equal(
    (await call("POST", "/templates", owner, template({ code: "MINE" })))
      .status,
    403,
  );
  assert.equal(
    (
      await call("PATCH", "/templates/BUYER_FIRST", owner, {
        version: 1,
        name: "x",
      })
    ).status,
    403,
  );
  const hidden = await call("GET", "/templates?includeInactive=true", owner);
  assert.equal(hidden.status, 403);
  assert.equal((await hidden.json()).code, "PERMISSION_DENIED");
});

test("a template names its milestone template; a draft of it starts from that one", async () => {
  // A milestone template of another type is refused.
  const other = await call(
    "POST",
    "/templates",
    admin,
    template({ code: "SERVICE_GOODS_WF", workflowId: "WF_GOODS_2STAGE" }),
  );
  assert.equal(other.status, 422);
  assert.deepEqual((await other.json()).errors, [
    { field: "workflowId", code: "INVALID_OPTION" },
  ]);

  const res = await call(
    "POST",
    "/templates",
    admin,
    template({
      code: "GOODS_TWO_STAGES",
      contractType: "GOODS_SUPPLY",
      workflowId: "WF_GOODS_2STAGE",
    }),
  );
  assert.equal(res.status, 201);
  assert.equal((await res.json()).data.workflowId, "WF_GOODS_2STAGE");

  const draft = await call("POST", "/contracts", owner, {
    templateId: "GOODS_TWO_STAGES",
    templateVersion: 1,
    title: "Cung cấp máy in",
    type: "GOODS_SUPPLY",
    supplierId: "S015",
    valueVnd: "300000000",
    startDate: "2027-01-05",
    endDate: "2027-06-30",
  });
  assert.equal(draft.status, 201, JSON.stringify(await draft.clone().json()));
  const { data } = await draft.json();
  assert.equal(data.workflowTemplate, "WF_GOODS_2STAGE");
  assert.equal(data.milestones.length, 2);

  // Another type drops it; null clears it back to the type's default.
  const moved = await call("PATCH", "/templates/GOODS_TWO_STAGES", admin, {
    version: 1,
    contractType: "SERVICES",
  });
  assert.equal((await moved.json()).data.workflowId, null);
  const set = await call("PATCH", "/templates/GOODS_TWO_STAGES", admin, {
    version: 2,
    workflowId: "WF_SERVICE_3STAGE",
  });
  assert.equal((await set.json()).data.workflowId, "WF_SERVICE_3STAGE");
  const cleared = await call("PATCH", "/templates/GOODS_TWO_STAGES", admin, {
    version: 3,
    workflowId: null,
  });
  assert.equal((await cleared.json()).data.workflowId, null);
});

test("a template's history shows who changed which fields, newest first; only its editors read it", async () => {
  const created = await call(
    "POST",
    "/templates",
    admin,
    template({ code: "HISTORY_KEPT", name: "Mẫu có lịch sử" }),
  );
  assert.equal(created.status, 201);
  const edited = await call("PATCH", "/templates/HISTORY_KEPT", admin, {
    version: 1,
    name: "Mẫu có lịch sử, đã sửa",
    penaltyRatePct: "0.5",
  });
  assert.equal(edited.status, 200);

  const res = await call("GET", "/templates/HISTORY_KEPT/history", admin);
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const { entries } = (await res.json()).data;
  assert.deepEqual(
    entries.map((e) => e.action),
    ["UPDATE", "CREATE"],
  );
  const [update, create] = entries;
  assert.equal(update.actorName, "u-admin");
  assert.equal(update.actorRole, "SYSTEM_ADMIN");
  const field = (name) => update.changes.find((c) => c.field === name);
  assert.deepEqual(field("name"), {
    field: "name",
    before: "Mẫu có lịch sử",
    after: "Mẫu có lịch sử, đã sửa",
  });
  assert.deepEqual(field("penaltyRatePct"), {
    field: "penaltyRatePct",
    before: "0.20",
    after: "0.50",
  });
  assert.ok(
    !update.changes.some((c) => c.field === "updatedBy"),
    "bookkeeping fields are left out",
  );
  assert.equal(
    create.changes.find((c) => c.field === "name").after,
    "Mẫu có lịch sử",
  );

  const forbidden = await call("GET", "/templates/HISTORY_KEPT/history", owner);
  assert.equal(forbidden.status, 403);
  const missing = await call("GET", "/templates/NOPE/history", admin);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, "RECORD_NOT_FOUND");
});

test("a template is deleted only when made here and no draft started from it", async () => {
  const made = await call(
    "POST",
    "/templates",
    admin,
    template({ code: "MADE_BY_MISTAKE" }),
  );
  assert.equal(made.status, 201);
  const drafter = await call("DELETE", "/templates/MADE_BY_MISTAKE", owner);
  assert.equal(drafter.status, 403);
  const deleted = await call("DELETE", "/templates/MADE_BY_MISTAKE", admin);
  assert.equal(deleted.status, 204);
  const all = (
    await (await call("GET", "/templates?includeInactive=true", admin)).json()
  ).data;
  assert.ok(!all.contractTemplates.some((t) => t.id === "MADE_BY_MISTAKE"));

  // A seed template and one a draft was started from are retired instead.
  const seed = await call("DELETE", "/templates/BUYER_FIRST", admin);
  assert.equal(seed.status, 409);
  assert.equal((await seed.json()).code, "SEED_NOT_DELETABLE");
  const used = await call("DELETE", "/templates/GOODS_TWO_STAGES", admin);
  assert.equal(used.status, 409);
  assert.equal((await used.json()).code, "STILL_IN_USE");
  const missing = await call("DELETE", "/templates/NOPE", admin);
  assert.equal(missing.status, 404);
});

test("a company's administrator deletes a template it made and no draft used", async () => {
  const orgAdmin = actor("u-org-admin", "ORG_ADMIN", "B010");
  const made = await call(
    "POST",
    "/templates",
    orgAdmin,
    template({ code: "NOVA_COPY", name: "Bản của Nova An" }),
  );
  assert.equal(made.status, 201, JSON.stringify(await made.clone().json()));
  assert.equal(
    (await call("DELETE", "/templates/NOVA_COPY", orgAdmin)).status,
    204,
  );
});

test("a company hides a shared template from its drafters only, and shows it again", async () => {
  const orgAdmin = actor("u-org-admin", "ORG_ADMIN", "B010");
  const otherOwner = actor("u-other", "CONTRACT_OWNER", "B020");
  const drafting = async (token) =>
    (
      await (await call("GET", "/templates", token)).json()
    ).data.contractTemplates.map((row) => row.id);

  const before = (
    await (await call("GET", "/templates", owner)).json()
  ).data.contractTemplates.find((row) => row.id === "THREE_PARTY");
  const hid = await call("PUT", "/templates/THREE_PARTY/hidden", orgAdmin, {
    hidden: true,
  });
  assert.equal(hid.status, 200, JSON.stringify(await hid.clone().json()));
  const view = (await hid.json()).data;
  assert.equal(view.hidden, true);
  assert.equal(
    view.version,
    before.version,
    "the template itself did not change",
  );

  assert.ok(!(await drafting(owner)).includes("THREE_PARTY"));
  assert.ok(
    (await drafting(otherOwner)).includes("THREE_PARTY"),
    "other companies still see it",
  );
  const admin = (
    await (
      await call("GET", "/templates?includeInactive=true", orgAdmin)
    ).json()
  ).data.contractTemplates.find((row) => row.id === "THREE_PARTY");
  assert.equal(admin.hidden, true, "the administration lists it, marked");

  const refused = await call("POST", "/contracts", owner, {
    templateId: "THREE_PARTY",
    templateVersion: before.version,
    title: "Ba bên",
    type: "GOODS_SUPPLY",
    supplierId: "S015",
    valueVnd: "100000000",
    startDate: "2027-01-01",
    endDate: "2027-06-30",
  });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, "CONTRACT_TEMPLATE_UNAVAILABLE");

  const shown = await call("PUT", "/templates/THREE_PARTY/hidden", orgAdmin, {
    hidden: false,
  });
  assert.equal((await shown.json()).data.hidden, false);
  assert.ok((await drafting(owner)).includes("THREE_PARTY"));
});

test("hiding: a company's own template is retired instead (409), drafters may not hide (403)", async () => {
  const orgAdmin = actor("u-org-admin", "ORG_ADMIN", "B010");
  await call(
    "POST",
    "/templates",
    orgAdmin,
    template({ code: "NOVA_OWN", name: "Của Nova An" }),
  );
  const own = await call("PUT", "/templates/NOVA_OWN/hidden", orgAdmin, {
    hidden: true,
  });
  assert.equal(own.status, 409);
  assert.equal((await own.json()).code, "TEMPLATE_NOT_SHARED");
  assert.equal(
    (
      await call("PUT", "/templates/BUYER_FIRST/hidden", owner, {
        hidden: true,
      })
    ).status,
    403,
  );
  assert.equal(
    (await call("PUT", "/templates/NOPE/hidden", orgAdmin, { hidden: true }))
      .status,
    404,
  );
  assert.equal(
    (await call("PUT", "/templates/BUYER_FIRST/hidden", orgAdmin, {})).status,
    400,
  );
});
