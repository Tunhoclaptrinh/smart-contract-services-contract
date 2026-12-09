// /contracts over HTTP on the built service (TV2 task 5): create from a template, BR-A01
// visibility, BR-A05 legal cap, signers, optimistic versions and milestone cutting.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signActorToken } from "../../packages/nest-common/dist/index.js";
import { startService, stopService } from "./helpers/service.mjs";

const dataDir = mkdtempSync(join(tmpdir(), "contract-drafts-"));
let base;
let child;

before(async () => {
  ({ child, base } = await startService({
    DATA_DIR: dataDir,
    SIGNING_CONTRACT_KEY: "test-signing-contract-key-00000000001",
  }));
});
after(async () => {
  await stopService(child);
  rmSync(dataDir, { recursive: true, force: true });
});

const actor = (id, role, organizationId) =>
  signActorToken({
    id,
    email: `${id}@example.test`,
    displayName: id,
    role,
    organizationId,
    roleChipOrganization:
      { B010: "Nova An Business JSC", S015: "Phú Minh Technology JSC" }[
        organizationId
      ] ?? organizationId,
    partyId: null,
    title: "",
    permissions: [],
  });
const owner = actor("u-owner", "CONTRACT_OWNER", "B010");
const colleague = actor("u-legal", "LEGAL_REVIEWER", "B010");
const supplier = actor("u-supplier", "SUPPLIER", "S015");
const stranger = actor("u-other", "CONTRACT_OWNER", "B020");

const call = (method, path, token, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body && { "content-type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
const draft = (overrides = {}) => ({
  templateId: "BUYER_FIRST",
  templateVersion: 1,
  title: "Cung cấp máy tính",
  type: "GOODS_SUPPLY",
  supplierId: "S015",
  valueVnd: "934570000",
  startDate: "2026-12-01",
  endDate: "2027-03-01",
  ...overrides,
});
const create = (overrides, token = owner) =>
  call("POST", "/contracts", token, draft(overrides));

test("a buyer drafts from a template: DRAFT, version 1, a code, the template copied", async () => {
  const res = await create();
  assert.equal(res.status, 201);
  const { data } = await res.json();
  assert.match(data.code, /^B010-\d{4}-\d{4}$/);
  assert.equal(data.id, data.code);
  assert.equal(data.state, "DRAFT");
  assert.equal(data.version, 1);
  assert.equal(data.organizationId, "B010");
  assert.deepEqual(data.templateSnapshot, {
    id: "BUYER_FIRST",
    version: 1,
    name: "Bên mua ký trước",
    contractType: "GOODS_SUPPLY",
    ruleSetId: "R_GOODS_STD",
    ruleSetVersion: "1.0.0",
    documentBody: "",
    signerRoles: "CONTRACT_OWNER;SUPPLIER",
  });
  // Terms the caller left out come from the template.
  assert.equal(data.graceDays, 5);
  assert.equal(data.penaltyRatePct, "0.10");
  assert.equal(data.maxPenaltyPct, "8.00");
  assert.equal(data.approvalPolicy, "SINGLE_BUYER_APPROVAL");
  assert.deepEqual(data.members, [
    { userId: "u-owner", party: "BUYER", role: "CONTRACT_OWNER", duties: [] },
  ]);
  assert.deepEqual(data.confirmations, []);
});

test("the free-order template drafts a contract with no fixed signing turns", async () => {
  const res = await create({ templateId: "CUSTOM" });
  assert.equal(res.status, 201);
  const { data } = await res.json();
  assert.equal(data.templateSnapshot.id, "CUSTOM");
  assert.equal(data.templateSnapshot.signerRoles ?? "", "");
  assert.equal(data.state, "DRAFT");
});

test("milestones are cut from the workflow of the type and total the contract value (BR-A03)", async () => {
  const { data } = await (await create()).json();
  assert.equal(data.workflowTemplate, "WF_GOODS_4STAGE");
  assert.deepEqual(
    data.milestones.map((m) => [m.sequence, m.type, m.paymentPercent]),
    [
      [1, "SIGNING", "20.00"],
      [2, "DELIVERY", "40.00"],
      [3, "ACCEPTANCE", "30.00"],
      [4, "WARRANTY", "10.00"],
    ],
  );
  const total = data.milestones.reduce((s, m) => s + BigInt(m.plannedVnd), 0n);
  assert.equal(total, 934570000n, "amounts total the value exactly");
  // Due dates inside the period, not decreasing, the last one on the end date (BR-A04).
  const dates = data.milestones.map((m) => m.dueDate);
  assert.deepEqual([...dates].sort(), dates);
  assert.ok(dates[0] >= "2026-12-01");
  assert.equal(dates.at(-1), "2027-03-01");
});

test("BR-A05: a penalty cap above the legal 8% is 422 with the field", async () => {
  const res = await create({ maxPenaltyPct: "10.00" });
  assert.equal(res.status, 422);
  assert.match(res.headers.get("content-type"), /problem\+json/);
  const body = await res.json();
  assert.equal(body.code, "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT");
  assert.deepEqual(
    body.errors.find((e) => e.field === "maxPenaltyPct"),
    { field: "maxPenaltyPct", code: "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT" },
  );
});

test("P1: the legal profile comes from the type; its cap of exactly 8.00 is allowed", async () => {
  const res = await create({ type: "SERVICES", maxPenaltyPct: "8.00" });
  assert.equal(res.status, 201);
  const { data } = await res.json();
  assert.equal(data.legalProfile, "COMMERCIAL");
  assert.equal(data.maxPenaltyPct, "8.00");

  const over = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    maxPenaltyPct: "8.01",
  });
  assert.equal(over.status, 422);
  assert.equal((await over.json()).code, "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT");
});

test("P2: a new draft proposes 30 days and 10.00% a year; null states none", async () => {
  const proposed = (await (await create()).json()).data;
  assert.equal(proposed.paymentTermDays, 30);
  assert.equal(proposed.latePaymentRatePct, "10.00");

  const none = (
    await (
      await create({ paymentTermDays: null, latePaymentRatePct: null })
    ).json()
  ).data;
  assert.equal(none.paymentTermDays, null);
  assert.equal(none.latePaymentRatePct, null);

  const agreed = await call("PATCH", `/contracts/${none.id}`, owner, {
    version: 1,
    paymentTermDays: 45,
    latePaymentRatePct: "7.5",
  });
  const after = (await agreed.json()).data;
  assert.deepEqual(
    [after.paymentTermDays, after.latePaymentRatePct],
    [45, "7.50"],
  );

  const half = await create({ paymentTermDays: 15 });
  assert.equal(half.status, 422);
  assert.deepEqual((await half.json()).errors, [
    { field: "latePaymentRatePct", code: "PAYMENT_TERMS_INCOMPLETE" },
  ]);
});

test("a rate without a cap, or an end before the start, is 422 with every problem", async () => {
  const res = await create({
    penaltyRatePct: "0.10",
    maxPenaltyPct: "0",
    endDate: "2026-11-01",
  });
  assert.equal(res.status, 422);
  const fields = (await res.json()).errors.map((e) => `${e.field}:${e.code}`);
  assert.ok(fields.includes("maxPenaltyPct:PENALTY_INCONSISTENT"), fields);
  assert.ok(fields.includes("endDate:INVALID_DATES"), fields);
});

test("a template that is not active, or changed since it was read, is 409", async () => {
  const gone = await create({ templateId: "NO_SUCH_TEMPLATE" });
  assert.equal(gone.status, 409);
  assert.equal((await gone.json()).code, "CONTRACT_TEMPLATE_UNAVAILABLE");
  const stale = await create({ templateVersion: 2 });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");
});

test("signers: one to four, both parties when several, each person once", async () => {
  const buyers = await create({
    signers: [
      { party: "BUYER", userId: "u-owner" },
      { party: "BUYER", userId: "u-legal" },
    ],
  });
  assert.equal(buyers.status, 422);
  assert.equal((await buyers.json()).code, "SIGNERS_BOTH_SIDES");
  const five = await create({
    signers: ["a", "b", "c", "d", "e"].map((id, i) => ({
      party: i ? "SUPPLIER" : "BUYER",
      userId: id,
    })),
  });
  assert.equal((await five.json()).code, "SIGNER_COUNT");
  const twice = await create({
    signers: [
      { party: "BUYER", userId: "u-owner" },
      { party: "SUPPLIER", userId: "u-owner" },
    ],
  });
  assert.equal((await twice.json()).code, "INVALID_SIGNER");
  const ok = await create({
    signers: [
      { party: "BUYER", userId: "u-owner" },
      { party: "SUPPLIER", userId: "u-supplier" },
    ],
  });
  assert.equal(ok.status, 201);
});

test("the supplier cannot be the buyer's own company", async () => {
  const res = await create({ supplierId: "B010" });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, "INVALID_SUPPLIER");
});

test("only buyer drafters create: a supplier gets 403", async () => {
  const res = await create({}, supplier);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, "PERMISSION_DENIED");
});

test("a versioned contract answers with its version in ETag and X-Resource-Version", async () => {
  const res = await create();
  const { data } = await res.clone().json();
  assert.equal(res.headers.get("x-resource-version"), "1");
  assert.equal(res.headers.get("etag"), `W/"${data.id}:1"`);
  const edited = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    title: "Đổi tên để tăng version",
  });
  assert.equal(edited.headers.get("x-resource-version"), "2");
  // A list names many records: no version header.
  const list = await call("GET", "/contracts?limit=1", owner);
  assert.equal(list.headers.get("x-resource-version"), null);
});

test("PATCH honours If-Match: the ETag kept must name the version sent (412 otherwise)", async () => {
  const res = await create();
  const etag = res.headers.get("etag");
  const { data } = await res.json();
  const patch = (headers, version) =>
    fetch(`${base}/contracts/${data.id}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${owner}`,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify({ version, title: `Sửa ${version}` }),
    });
  const stale = await patch({ "if-match": etag }, 2);
  assert.equal(stale.status, 412);
  assert.equal((await stale.json()).code, "IF_MATCH_MISMATCH");
  const ok = await patch({ "if-match": etag }, 1);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("x-resource-version"), "2");
  const other = await patch({ "if-match": 'W/"OTHER-ID:2"' }, 2);
  assert.equal(other.status, 412, "an ETag of another contract never matches");
});

test("malformed bodies are 400 with the field, unknown fields refused", async () => {
  const res = await create({ valueVnd: "abc", hacked: true });
  assert.equal(res.status, 400);
  const fields = (await res.json()).errors.map((e) => e.field);
  assert.ok(fields.includes("valueVnd"), fields);
  assert.ok(fields.includes("hacked"), fields);
});

test("a pending supplier needs a name and a 10-digit tax code, nothing else", async () => {
  const res = await create({
    supplierId: undefined,
    pendingSupplier: { name: "", taxCode: "12345", email: "a@b.vn" },
  });
  assert.equal(res.status, 400);
  const fields = (await res.json()).errors.map((e) => e.field);
  for (const field of ["name", "taxCode", "email"])
    assert.ok(
      fields.some((f) => f.endsWith(field)),
      `${field} in ${fields}`,
    );
});

test("BR-A01: only members see a draft; the supplier and other people get 404", async () => {
  const { data } = await (await create({ title: "Hợp đồng riêng tư" })).json();
  const mine = await call("GET", `/contracts/${data.id}`, owner);
  assert.equal(mine.status, 200);
  for (const [who, token] of [
    ["colleague who is not a member", colleague],
    ["supplier before review", supplier],
    ["another company", stranger],
  ]) {
    const res = await call("GET", `/contracts/${data.id}`, token);
    assert.equal(res.status, 404, who);
    assert.equal((await res.json()).code, "RECORD_NOT_FOUND", who);
  }
  const unknown = await call("GET", "/contracts/NOPE", owner);
  assert.equal(unknown.status, 404);

  const listed = await (await call("GET", "/contracts", owner)).json();
  assert.ok(listed.data.items.some((item) => item.id === data.id));
  const hidden = await (await call("GET", "/contracts", stranger)).json();
  assert.equal(hidden.data.total, 0);
});

test("the list filters by status and text and pages", async () => {
  await create({ title: "Bảo trì máy chủ", type: "MAINTENANCE" });
  const found = await (
    await call("GET", "/contracts?search=b%E1%BA%A3o%20tr%C3%AC", owner)
  ).json();
  assert.ok(found.data.items.length >= 1);
  assert.ok(found.data.items.every((i) => /bảo trì/i.test(i.title)));
  const none = await (
    await call("GET", "/contracts?status=ACTIVE", owner)
  ).json();
  assert.equal(none.data.total, 0);
  const paged = await (
    await call("GET", "/contracts?page=1&pageSize=2", owner)
  ).json();
  assert.equal(paged.data.items.length, 2);
  assert.ok(paged.data.total > 2);
  const bad = await call("GET", "/contracts?status=NOPE", owner);
  assert.equal(bad.status, 400);
});

test("the list takes the shared query: filters, facets, sort and whose turn", async () => {
  await create({
    title: "Dịch vụ vận hành",
    type: "SERVICES",
    valueVnd: "900000000",
  });
  const list = async (query) =>
    (await (await call("GET", `/contracts?${query}`, owner)).json()).data;
  const filters = encodeURIComponent(JSON.stringify({ type: ["SERVICES"] }));
  const services = await list(`filters=${filters}&limit=50`);
  assert.ok(services.items.length >= 1);
  assert.ok(services.items.every((i) => i.type === "SERVICES"));
  // Facets count the caller's contracts for the tiles and the filter options.
  const status = Object.fromEntries(
    services.facets.status.map((f) => [f.value, f.count]),
  );
  assert.ok(status.DRAFT >= 1);
  assert.ok(services.facets.type.some((f) => f.value === "MAINTENANCE"));
  // An open draft of a buyer drafter is their turn.
  const turn = await list(
    `filters=${encodeURIComponent(JSON.stringify({ yourTurn: [true] }))}`,
  );
  assert.ok(
    turn.items.every((i) => i.yourTurn === true && i.state === "DRAFT"),
  );
  // Whole VND sorts as numbers: 900 000 000 before 1 234 570 000.
  const cheap = await list("sortBy=valueVnd&sortOrder=asc&limit=1");
  assert.equal(cheap.items[0].valueVnd, "900000000");
  assert.equal(cheap.pageSize, 1, "pageSize repeats limit for older callers");

  const unknown = await call(
    "GET",
    `/contracts?filters=${encodeURIComponent(JSON.stringify({ secret: ["x"] }))}`,
    owner,
  );
  assert.equal(unknown.status, 400);
  assert.equal((await unknown.json()).code, "INVALID_FILTER");
  const broken = await call("GET", "/contracts?filters=%7Bnope", owner);
  assert.equal(broken.status, 400);
});

test("the generic /resources CRUD cannot edit or delete a draft (managed origin)", async () => {
  const { data } = await (await create()).json();
  const edit = await call(
    "PATCH",
    `/resources/contract-drafts/${data.id}`,
    owner,
    { version: 1, title: "Sửa lén qua CRUD chung" },
  );
  assert.equal(edit.status, 403);
  assert.equal((await edit.json()).code, "MANAGED_RECORD");
  const remove = await call(
    "DELETE",
    `/resources/contract-drafts/${data.id}`,
    owner,
  );
  assert.equal(remove.status, 403);
  assert.equal((await remove.json()).code, "MANAGED_RECORD");
  const still = await (
    await call("GET", `/contracts/${data.id}`, owner)
  ).json();
  assert.equal(still.data.title, "Cung cấp máy tính");
});

test("PATCH changes only the fields sent; the others and the milestones stay", async () => {
  const { data } = await (await create({ graceDays: 7 })).json();
  const res = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    title: "Chỉ đổi tên",
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.equal(after.title, "Chỉ đổi tên");
  assert.equal(after.version, 2);
  for (const key of [
    "graceDays",
    "valueVnd",
    "startDate",
    "endDate",
    "maxPenaltyPct",
    "templateSnapshot",
    "milestones",
  ])
    assert.deepEqual(after[key], data[key], key);
});

test("PATCH needs the version read; an edit raises it and a new type cuts new milestones", async () => {
  const { data } = await (await create()).json();
  const stale = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 9,
    title: "Đổi tên",
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");

  const edited = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    type: "SOFTWARE_IMPLEMENTATION",
    valueVnd: "950000000",
  });
  assert.equal(edited.status, 200);
  const after = (await edited.json()).data;
  assert.equal(after.version, 2);
  assert.equal(after.valueVnd, "950000000");
  assert.equal(after.workflowTemplate, "WF_SOFTWARE_5STAGE");
  assert.equal(after.milestones.length, 5);
  assert.equal(
    after.milestones.reduce((s, m) => s + BigInt(m.plannedVnd), 0n),
    950000000n,
  );

  const capped = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    maxPenaltyPct: "9",
  });
  assert.equal(capped.status, 422);
  assert.equal((await capped.json()).code, "PENALTY_CAP_EXCEEDS_LEGAL_LIMIT");

  const outsider = await call("PATCH", `/contracts/${data.id}`, colleague, {
    version: 2,
    title: "Không phải thành viên",
  });
  assert.equal(outsider.status, 404);
});

// PUT /contracts/{id}/milestones (task 6): the four GOODS milestones of a fresh draft.
const goodsEdits = (milestones, changes = {}) =>
  milestones.map((m) => ({
    sequence: m.sequence,
    paymentPercent: m.paymentPercent,
    dueDate: m.dueDate,
    ...changes[m.sequence],
  }));

test("PUT milestones edits shares and dates; amounts recomputed, version raised", async () => {
  const { data } = await (await create()).json();
  const res = await call("PUT", `/contracts/${data.id}/milestones`, owner, {
    version: 1,
    milestones: goodsEdits(data.milestones, {
      1: { paymentPercent: "10" },
      2: { paymentPercent: "50", eventTypes: ["DELIVERY", "INVOICE"] },
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.equal(after.version, 2);
  assert.deepEqual(
    after.milestones.map((m) => [m.paymentPercent, m.source]),
    [
      ["10.00", "EDITED"],
      ["50.00", "EDITED"],
      ["30.00", "WORKFLOW"],
      ["10.00", "WORKFLOW"],
    ],
  );
  assert.deepEqual(after.milestones[1].eventTypes, ["DELIVERY", "INVOICE"]);
  assert.equal(
    after.milestones.reduce((s, m) => s + BigInt(m.plannedVnd), 0n),
    934570000n,
    "amounts still total the value",
  );
  assert.deepEqual(after.confirmations, []);
});

test("PUT milestones: BR-A03 split, BR-A04 dates and a missing milestone are 422", async () => {
  const { data } = await (await create()).json();
  const put = (milestones) =>
    call("PUT", `/contracts/${data.id}/milestones`, owner, {
      version: 1,
      milestones,
    });

  const split = await put(
    goodsEdits(data.milestones, { 4: { paymentPercent: "9.99" } }),
  );
  assert.equal(split.status, 422);
  assert.equal((await split.json()).code, "PAYMENT_SPLIT_INVALID");

  const late = await put(
    goodsEdits(data.milestones, { 4: { dueDate: "2027-03-02" } }),
  );
  assert.equal(late.status, 422);
  const lateBody = await late.json();
  assert.equal(lateBody.code, "MILESTONE_DATES_INVALID");
  assert.deepEqual(lateBody.errors, [
    { field: "milestones.3.dueDate", code: "MILESTONE_DATES_INVALID" },
  ]);

  // A day the calendar does not have, though it sorts inside the period as text.
  const impossible = await put(
    goodsEdits(data.milestones, { 4: { dueDate: "2027-02-30" } }),
  );
  assert.equal(impossible.status, 422);
  assert.deepEqual((await impossible.json()).errors, [
    { field: "milestones.3.dueDate", code: "MILESTONE_DATES_INVALID" },
  ]);

  // Removing a milestone leaves the shares short of 100.
  const short = await put(goodsEdits(data.milestones).slice(0, 3));
  assert.equal(short.status, 422);
  assert.equal((await short.json()).code, "PAYMENT_SPLIT_INVALID");
  const unknown = await put([
    ...goodsEdits(data.milestones).slice(0, 3),
    { sequence: 7, paymentPercent: "10", dueDate: "2026-12-01" },
  ]);
  assert.equal(unknown.status, 422);
  assert.equal((await unknown.json()).code, "MILESTONE_EDIT_INVALID");

  // Nothing was saved by the refused edits.
  const { data: unchanged } = await (
    await call("GET", `/contracts/${data.id}`, owner)
  ).json();
  assert.equal(unchanged.version, 1);
  assert.deepEqual(unchanged.milestones, data.milestones);
});

test("PUT milestones: malformed document 400, unknown document 422, stale version 409, other people 404", async () => {
  const { data } = await (await create()).json();
  const edits = goodsEdits(data.milestones);

  const unknown = await call("PUT", `/contracts/${data.id}/milestones`, owner, {
    version: 1,
    milestones: goodsEdits(data.milestones, { 1: { eventTypes: ["PHOTO"] } }),
  });
  assert.equal(unknown.status, 422);
  assert.match(
    JSON.stringify(await unknown.json()),
    /milestones\.0\.eventTypes.*INVALID_OPTION/,
  );
  const malformed = await call(
    "PUT",
    `/contracts/${data.id}/milestones`,
    owner,
    {
      version: 1,
      milestones: goodsEdits(data.milestones, { 1: { eventTypes: ["photo"] } }),
    },
  );
  assert.equal(malformed.status, 400);

  const stale = await call("PUT", `/contracts/${data.id}/milestones`, owner, {
    version: 5,
    milestones: edits,
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");

  for (const token of [colleague, stranger]) {
    const res = await call("PUT", `/contracts/${data.id}/milestones`, token, {
      version: 1,
      milestones: edits,
    });
    assert.equal(res.status, 404);
  }
});

test("PUT milestones adds a milestone of the rule set and removes one; duties follow, the draft shows it differs", async () => {
  const { data } = await (await create()).json();
  const members = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members: [
      {
        userId: "u-owner",
        party: "BUYER",
        role: "CONTRACT_OWNER",
        duties: [
          { sequence: 2, duty: "APPROVER" },
          { sequence: 3, duty: "APPROVER" },
        ],
      },
      {
        userId: "u-legal",
        party: "BUYER",
        duties: [
          { sequence: 1, duty: "EXECUTOR" },
          { sequence: 3, duty: "EXECUTOR" },
        ],
        eventTypes: ["CONTRACT_SIGNED", "ACCEPTANCE"],
      },
      {
        userId: "u-supplier",
        party: "SUPPLIER",
        duties: [
          { sequence: 2, duty: "EXECUTOR" },
          { sequence: 4, duty: "EXECUTOR" },
        ],
        eventTypes: ["DELIVERY", "WARRANTY_COMPLETED"],
      },
    ],
  });
  assert.equal(
    members.status,
    200,
    JSON.stringify(await members.clone().json()),
  );
  const [signing, delivery, acceptance, warranty] = data.milestones;
  const edits = (type) => [
    {
      sequence: signing.sequence,
      paymentPercent: "30",
      dueDate: signing.dueDate,
    },
    { type, paymentPercent: "20", dueDate: delivery.dueDate },
    {
      sequence: acceptance.sequence,
      paymentPercent: "50",
      dueDate: acceptance.dueDate,
    },
  ];
  const outside = await call("PUT", `/contracts/${data.id}/milestones`, owner, {
    version: 2,
    milestones: edits("PHOTO_SHOOT"),
  });
  assert.equal(outside.status, 422);
  assert.match(
    JSON.stringify(await outside.json()),
    /milestones\.1\.type.*MILESTONE_TYPE_NOT_IN_RULE_SET/,
  );

  const res = await call("PUT", `/contracts/${data.id}/milestones`, owner, {
    version: 2,
    milestones: edits("WARRANTY"),
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.deepEqual(
    after.milestones.map((m) => [m.sequence, m.type, m.source]),
    [
      [1, signing.type, "EDITED"],
      [2, "WARRANTY", "ADDED"],
      [3, acceptance.type, "EDITED"],
    ],
  );
  // Named and filled from the milestone type catalogue.
  assert.equal(after.milestones[1].name, "Bảo hành");
  assert.deepEqual(after.milestones[1].eventTypes, warranty.eventTypes);
  // Delivery and the workflow's warranty were removed; acceptance moved from 3 to 3.
  assert.deepEqual(
    after.removedMilestones.map((m) => m.type),
    [delivery.type, warranty.type],
  );
  // Duties of removed milestones go; the others keep their milestone under its new number.
  assert.deepEqual(
    after.members.map((m) => [m.userId, m.duties.map((d) => d.sequence)]),
    [
      ["u-owner", [3]],
      ["u-legal", [1, 3]],
      ["u-supplier", []],
    ],
  );
});

test('a drafter adds a "Mốc khác" they name; a person always approves it', async () => {
  const { data } = await (await create()).json();
  const [signing, delivery, acceptance, warranty] = data.milestones;
  const kept = (m, paymentPercent) => ({
    sequence: m.sequence,
    paymentPercent,
    dueDate: m.dueDate,
  });
  const other = (extra) => ({
    type: "OTHER",
    paymentPercent: "10",
    dueDate: acceptance.dueDate,
    ...extra,
  });
  const put = (milestones, version = 1) =>
    call("PUT", `/contracts/${data.id}/milestones`, owner, {
      version,
      milestones,
    });
  const list = (custom) => [
    kept(signing, "20"),
    kept(delivery, "30"),
    custom,
    kept(acceptance, "30"),
    kept(warranty, "10"),
  ];

  const unnamed = await put(list(other()));
  assert.equal(unnamed.status, 422);
  assert.match(
    JSON.stringify(await unnamed.json()),
    /milestones\.2\.name.*REQUIRED/,
  );
  const waived = await put(list(other({ name: "Lắp đặt", approval: "NONE" })));
  assert.equal(waived.status, 422);
  assert.match(
    JSON.stringify(await waived.json()),
    /milestones\.2\.approval.*APPROVAL_REQUIRED/,
  );
  const renamed = await put([
    { ...kept(signing, "20"), name: "Ký" },
    kept(delivery, "30"),
    kept(acceptance, "40"),
    kept(warranty, "10"),
  ]);
  assert.equal(renamed.status, 422);
  assert.match(
    JSON.stringify(await renamed.json()),
    /milestones\.0\.name.*INVALID_OPTION/,
  );

  const res = await put(
    list(
      other({
        name: "  Lắp đặt tại công trường ",
        eventTypes: ["ACCEPTANCE"],
        evidenceNote: " Có chữ ký kỹ thuật hai bên, kèm ảnh tại công trường ",
      }),
    ),
  );
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.deepEqual(
    [
      after.milestones[2].type,
      after.milestones[2].name,
      after.milestones[2].approval,
    ],
    ["OTHER", "Lắp đặt tại công trường", "CONTRACT"],
  );
  assert.equal(
    after.milestones[2].evidenceNote,
    "Có chữ ký kỹ thuật hai bên, kèm ảnh tại công trường",
  );
  // A kept milestone not given a requirement keeps none.
  assert.equal(after.milestones[0].evidenceNote, "");
});

// PUT /contracts/{id}/members (task 6): duties on the four GOODS milestones.
const duty = (sequence, kind) => ({ sequence, duty: kind });
const team = () => [
  {
    userId: "u-owner",
    party: "BUYER",
    role: "CONTRACT_OWNER",
    duties: [duty(2, "APPROVER"), duty(3, "APPROVER")],
  },
  {
    userId: "u-legal",
    party: "BUYER",
    duties: [duty(1, "EXECUTOR"), duty(3, "EXECUTOR")],
    eventTypes: ["CONTRACT_SIGNED", "ACCEPTANCE"],
  },
  {
    userId: "u-supplier",
    party: "SUPPLIER",
    duties: [duty(2, "EXECUTOR"), duty(4, "EXECUTOR")],
    eventTypes: ["DELIVERY", "WARRANTY_COMPLETED"],
  },
];

test("PUT members sets duties; a new buyer member sees the draft, the supplier not yet", async () => {
  const { data } = await (await create()).json();
  assert.equal(
    (await call("GET", `/contracts/${data.id}`, colleague)).status,
    404,
  );
  const res = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members: team(),
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.equal(after.version, 2);
  assert.deepEqual(
    after.members.map((m) => [m.userId, m.duties.length]),
    [
      ["u-owner", 2],
      ["u-legal", 2],
      ["u-supplier", 2],
    ],
  );
  assert.equal(
    (await call("GET", `/contracts/${data.id}`, colleague)).status,
    200,
  );
  // BR-A01: the supplier is a member but the draft has not been sent for review.
  assert.equal(
    (await call("GET", `/contracts/${data.id}`, supplier)).status,
    404,
  );
});

test("PUT members: BR-A06 executor and document side, BR-A07 SoD, the editor kept", async () => {
  const { data } = await (await create()).json();
  const put = (members) =>
    call("PUT", `/contracts/${data.id}/members`, owner, {
      version: 1,
      members,
    });
  const expect422 = async (members, code) => {
    const res = await put(members);
    assert.equal(res.status, 422);
    assert.equal((await res.json()).code, code);
  };

  const noWarranty = team();
  noWarranty[2].duties = [duty(2, "EXECUTOR")];
  await expect422(noWarranty, "EXECUTOR_MISSING");

  const wrongSide = team();
  wrongSide[2].eventTypes = ["ACCEPTANCE"];
  await expect422(wrongSide, "EVENT_WRONG_SIDE");

  const ownWork = team();
  ownWork[1].duties.push(duty(1, "APPROVER"));
  await expect422(ownWork, "SOD_CONFLICT");

  await expect422(team().slice(1), "INVALID_MEMBER");

  const { data: unchanged } = await (
    await call("GET", `/contracts/${data.id}`, owner)
  ).json();
  assert.equal(unchanged.version, 1);
});

test("PUT members: bad duty 400, stale version 409, the supplier 403", async () => {
  const { data } = await (await create()).json();
  const badDuty = team();
  badDuty[0].duties = [{ sequence: 1, duty: "WATCHER" }];
  const bad = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members: badDuty,
  });
  assert.equal(bad.status, 400);

  const stale = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 3,
    members: team(),
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");

  const denied = await call("PUT", `/contracts/${data.id}/members`, supplier, {
    version: 1,
    members: team(),
  });
  assert.equal(denied.status, 403);
});

test("a new type drops duties on milestones the new workflow does not have", async () => {
  const { data } = await (await create()).json();
  await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members: team(),
  });
  // GOODS has four milestones, MAINTENANCE three.
  const res = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    type: "MAINTENANCE",
  });
  assert.equal(res.status, 200);
  const after = (await res.json()).data;
  assert.equal(after.milestones.length, 3);
  const supplierMember = after.members.find((m) => m.userId === "u-supplier");
  assert.deepEqual(supplierMember.duties, [duty(2, "EXECUTOR")]);
});

// POST /contracts/{id}/transitions (task 7): the state machine over HTTP.
const finance = actor("u-finance", "FINANCE_APPROVER", "B010");
const signers = [
  { party: "BUYER", userId: "u-owner" },
  { party: "SUPPLIER", userId: "u-supplier" },
];
/** A draft with members, duties and signers: ready to be sent for review, at version 2. */
const readyDraft = async (members = team()) => {
  const { data } = await (await create({ signers })).json();
  const res = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members,
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  return (await res.json()).data;
};
const move = (id, token, action, version, reason) =>
  call("POST", `/contracts/${id}/transitions`, token, {
    action,
    version,
    ...(reason !== undefined && { reason }),
  });

test("SUBMIT_REVIEW sends a ready draft: IN_REVIEW, the supplier sees it, the terms lock", async () => {
  const data = await readyDraft();
  const res = await move(data.id, owner, "SUBMIT_REVIEW", 2);
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.equal(after.state, "IN_REVIEW");
  assert.equal(after.version, 2, "a transition keeps the version");

  assert.equal(
    (await call("GET", `/contracts/${data.id}`, supplier)).status,
    200,
  );
  const edit = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    title: "Đổi tên",
  });
  assert.equal(edit.status, 409);
  assert.equal((await edit.json()).code, "CONTRACT_LOCKED");

  const again = await move(data.id, owner, "SUBMIT_REVIEW", 2);
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, "INVALID_TRANSITION");
});

test("SUBMIT_REVIEW: an unready draft 422, a member without draft rights 403", async () => {
  // No duties yet and the supplier signer is not a member.
  const { data } = await (await create({ signers })).json();
  const unready = await move(data.id, owner, "SUBMIT_REVIEW", 1);
  assert.equal(unready.status, 422);
  const body = await unready.json();
  assert.ok(body.errors.some((e) => e.code === "EXECUTOR_MISSING"));
  assert.ok(
    body.errors.some(
      (e) => e.field === "signers.1.userId" && e.code === "INVALID_SIGNER",
    ),
  );

  const withFinance = [
    ...team(),
    { userId: "u-finance", party: "BUYER", duties: [] },
  ];
  const ready = await readyDraft(withFinance);
  const denied = await move(ready.id, finance, "SUBMIT_REVIEW", 2);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "PERMISSION_DENIED");
  const stranger404 = await move(ready.id, stranger, "SUBMIT_REVIEW", 2);
  assert.equal(stranger404.status, 404);
});

test("the template's signing order is checked on review: count, party and role of each turn", async () => {
  // "Supplier signs first": the buyer-first signers of readyDraft are the wrong way round.
  const { data } = await (
    await create({ templateId: "SUPPLIER_FIRST", signers })
  ).json();
  const members = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members: team(),
  });
  assert.equal(members.status, 200);
  const wrong = await move(data.id, owner, "SUBMIT_REVIEW", 2);
  assert.equal(wrong.status, 422);
  const errors = (await wrong.json()).errors;
  assert.ok(
    errors.some(
      (e) =>
        e.field === "signers.0.userId" && e.code === "SIGNER_ORDER_MISMATCH",
    ),
  );

  // In the template's order it goes to review.
  await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    signers: [...signers].reverse(),
  });
  const right = await move(data.id, owner, "SUBMIT_REVIEW", 3);
  assert.equal(right.status, 200, JSON.stringify(await right.clone().json()));

  // One signer for a two-role template is too few.
  const { data: short } = await (
    await create({ signers: [signers[0]] })
  ).json();
  await call("PUT", `/contracts/${short.id}/members`, owner, {
    version: 1,
    members: team(),
  });
  const few = await move(short.id, owner, "SUBMIT_REVIEW", 2);
  assert.equal(few.status, 422);
  assert.ok(
    (await few.json()).errors.some(
      (e) => e.field === "signers" && e.code === "SIGNER_ORDER_MISMATCH",
    ),
  );
});

test("CANCEL keeps the reason; a stale version 409; a cancelled contract stays cancelled", async () => {
  const { data } = await (await create()).json();
  const stale = await move(data.id, owner, "CANCEL", 9);
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");

  const res = await move(data.id, owner, "CANCEL", 1, "  Đổi nhà cung cấp ");
  assert.equal(res.status, 200);
  const after = (await res.json()).data;
  assert.equal(after.state, "CANCELLED");
  assert.equal(after.cancelReason, "Đổi nhà cung cấp");

  const again = await move(data.id, owner, "SUBMIT_REVIEW", 1);
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, "INVALID_TRANSITION");
});

// CANCEL is the buyer's (transitions.ts): the supplier and a buyer member without draft rights
// are refused; from AGREED, before any signing session, the buyer may still cancel.
test("CANCEL: the supplier and the finance approver get 403; an agreed contract may be cancelled", async () => {
  const withFinance = [
    ...team(),
    { userId: "u-finance", party: "BUYER", duties: [] },
  ];
  const data = await readyDraft(withFinance);
  const byFinance = await move(data.id, finance, "CANCEL", 2);
  assert.equal(byFinance.status, 403);
  assert.equal((await byFinance.json()).code, "PERMISSION_DENIED");

  // The supplier sees the draft once it is sent for review.
  assert.equal((await move(data.id, owner, "SUBMIT_REVIEW", 2)).status, 200);
  const bySupplier = await move(data.id, supplier, "CANCEL", 2);
  assert.equal(bySupplier.status, 403);
  assert.equal((await bySupplier.json()).code, "PERMISSION_DENIED");
  const unchanged = await call("GET", `/contracts/${data.id}`, owner);
  assert.equal((await unchanged.json()).data.state, "IN_REVIEW");

  assert.equal((await move(data.id, owner, "CONFIRM", 2)).status, 200);
  assert.equal((await move(data.id, supplier, "CONFIRM", 2)).status, 200);
  const res = await move(data.id, owner, "CANCEL", 2, "Hết ngân sách");
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal((await res.json()).data.state, "CANCELLED");
});

test("REQUEST_CHANGES: the supplier with a reason; the buyer edits and sends again", async () => {
  const data = await readyDraft();
  await move(data.id, owner, "SUBMIT_REVIEW", 2);

  const ownSide = await move(data.id, owner, "REQUEST_CHANGES", 2, "Sửa hạn");
  assert.equal(ownSide.status, 403);
  const noReason = await move(data.id, supplier, "REQUEST_CHANGES", 2, "  ");
  assert.equal(noReason.status, 422);
  assert.deepEqual((await noReason.json()).errors, [
    { field: "reason", code: "REASON_REQUIRED" },
  ]);

  const res = await move(
    data.id,
    supplier,
    "REQUEST_CHANGES",
    2,
    "Dời hạn giao hàng",
  );
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.equal(after.state, "CHANGES_REQUESTED");
  assert.equal(after.changeRequest.reason, "Dời hạn giao hàng");
  assert.equal(after.changeRequest.userId, "u-supplier");

  const edit = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    title: "Cung cấp máy tính (sửa)",
  });
  assert.equal(edit.status, 200);
  const resent = await move(data.id, owner, "SUBMIT_REVIEW", 3);
  assert.equal(resent.status, 200);
  assert.equal((await resent.json()).data.state, "IN_REVIEW");
});

test("BR-A08: both parties confirm the same version, then AGREED", async () => {
  const data = await readyDraft();
  await move(data.id, owner, "SUBMIT_REVIEW", 2);

  const first = await move(data.id, owner, "CONFIRM", 2);
  assert.equal(first.status, 200);
  const half = (await first.json()).data;
  assert.equal(half.state, "IN_REVIEW", "one party is not enough");
  assert.deepEqual(
    half.confirmations.map((c) => [c.party, c.userId, c.contractVersion]),
    [["BUYER", "u-owner", 2]],
  );

  // The same party again replaces its confirmation instead of counting twice.
  await move(data.id, colleague, "CONFIRM", 2);
  const second = await move(data.id, supplier, "CONFIRM", 2);
  const agreed = (await second.json()).data;
  assert.equal(agreed.state, "AGREED");
  assert.deepEqual(agreed.confirmations.map((c) => c.userId).sort(), [
    "u-legal",
    "u-supplier",
  ]);
});

test("BR-A08: a confirmation of terms that changed is reset", async () => {
  const data = await readyDraft();
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, owner, "CONFIRM", 2);
  await move(data.id, supplier, "REQUEST_CHANGES", 2, "Sửa giá");
  await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    valueVnd: "990000000",
  });
  const resent = (await (await move(data.id, owner, "SUBMIT_REVIEW", 3)).json())
    .data;
  assert.deepEqual(resent.confirmations, [], "the buyer must confirm again");

  const old = await move(data.id, supplier, "CONFIRM", 2);
  assert.equal(old.status, 409);
  assert.equal((await old.json()).code, "CONFIRMATION_RESET");
});

const internal = (
  id,
  body,
  key = "test-signing-contract-key-00000000001",
  idempotency = "test-saga:ACTIVATE",
) =>
  fetch(
    `${base}/internal/signing/contracts/${id}${body ? "/transitions" : ""}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        "x-signing-key": key,
        "content-type": "application/json",
        ...(idempotency ? { "Idempotency-Key": idempotency } : {}),
      },
      body: body && JSON.stringify(body),
    },
  );

test("a person may lock an agreed contract for signing, but only signing activates or unlocks it", async () => {
  const withFinance = [
    ...team(),
    { userId: "u-finance", party: "BUYER", duties: [] },
    { userId: "u-audit", party: "BUYER", duties: [] },
  ];
  // A member without signing:sign or signing:cancel, and a person outside the contract.
  const auditor = actor("u-audit", "ADMIN_AUDITOR", "B010");
  const data = await readyDraft(withFinance);
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  const early = await move(data.id, owner, "LOCK", 2);
  assert.equal(early.status, 409);
  assert.equal((await early.json()).code, "INVALID_TRANSITION");
  await move(data.id, owner, "CONFIRM", 2);
  await move(data.id, supplier, "CONFIRM", 2);

  const denied = await move(data.id, auditor, "LOCK", 2);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "PERMISSION_DENIED");
  assert.equal((await move(data.id, stranger, "LOCK", 2)).status, 404);
  const locked = await move(data.id, owner, "LOCK", 2);
  assert.equal(locked.status, 200);
  assert.equal((await locked.json()).data.state, "SIGNING");

  // Nobody's token activates a contract nobody has signed, nor reopens a signing in progress:
  // not the owner, not a signer of the supplier.
  for (const action of ["ACTIVATE", "UNLOCK"])
    for (const who of [owner, supplier]) {
      const refused = await move(data.id, who, action, 2);
      assert.equal(refused.status, 403, action);
      assert.equal((await refused.json()).code, "SIGNING_ACTION_FORBIDDEN");
    }
  const still = (
    await (await call("GET", `/contracts/${data.id}`, owner)).json()
  ).data;
  assert.equal(still.state, "SIGNING");
  assert.equal(still.activatedAt ?? null, null);

  // Signing, once every signature is in, activates it on its own route.
  const activated = await internal(data.id, { action: "ACTIVATE", version: 2 });
  assert.equal(activated.status, 200);
  const active = (
    await (await call("GET", `/contracts/${data.id}`, supplier)).json()
  ).data;
  assert.equal(active.state, "ACTIVE");
  assert.ok(active.activatedAt);

  const cancel = await move(data.id, owner, "CANCEL", 2);
  assert.equal(cancel.status, 409, "an active contract is not cancelled");
  assert.equal((await cancel.json()).code, "INVALID_TRANSITION");
});

test("LOCK needs one of the signers or a buyer who runs the signing", async () => {
  const withAuditor = [
    ...team(),
    { userId: "u-finance", party: "BUYER", duties: [] },
    { userId: "u-audit", party: "BUYER", duties: [] },
  ];
  const data = await readyDraft(withAuditor);
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, owner, "CONFIRM", 2);
  await move(data.id, supplier, "CONFIRM", 2);
  // A member without signing:sign or signing:cancel.
  const auditor = actor("u-audit", "ADMIN_AUDITOR", "B010");
  const denied = await move(data.id, auditor, "LOCK", 2);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "PERMISSION_DENIED");
  assert.equal((await move(data.id, stranger, "LOCK", 2)).status, 404);
  // signing:sign is "assigned": a finance approver who is not a signer of this contract may not.
  assert.equal((await move(data.id, finance, "LOCK", 2)).status, 403);
  // The supplier's signer may open the signing.
  assert.equal((await move(data.id, supplier, "LOCK", 2)).status, 200);
});

test("BR-A01: a draft cancelled before review stays hidden from the supplier", async () => {
  const data = await readyDraft();
  const cancelled = await move(data.id, owner, "CANCEL", 2, "Không cần nữa");
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).data.state, "CANCELLED");
  assert.equal(
    (await call("GET", `/contracts/${data.id}`, supplier)).status,
    404,
  );
  // Once sent for review, the supplier keeps seeing it even after a cancel.
  const sent = await readyDraft();
  assert.equal((await move(sent.id, owner, "SUBMIT_REVIEW", 2)).status, 200);
  assert.equal((await move(sent.id, owner, "CANCEL", 2)).status, 200);
  const res = await call("GET", `/contracts/${sent.id}`, supplier);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.state, "CANCELLED");
});

// GET, POST /contracts/{id}/comments (task 7): the review thread.
test("members comment while the terms are discussed, oldest first", async () => {
  const data = await readyDraft();
  const add = (token, text) =>
    call("POST", `/contracts/${data.id}/comments`, token, { text });

  const first = await add(owner, " Mời bên bán xem điều khoản ");
  assert.equal(first.status, 201);
  const comment = (await first.json()).data;
  assert.equal(comment.text, "Mời bên bán xem điều khoản");
  assert.equal(comment.party, "BUYER");

  // A draft not yet sent: the supplier does not see it, nor its thread (BR-A01).
  assert.equal((await add(supplier, "Chào")).status, 404);
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  assert.equal((await add(supplier, "Đã nhận")).status, 201);

  const res = await call("GET", `/contracts/${data.id}/comments`, supplier);
  assert.equal(res.status, 200);
  const thread = (await res.json()).data;
  assert.deepEqual(
    thread.map((c) => [c.userId, c.party]),
    [
      ["u-owner", "BUYER"],
      ["u-supplier", "SUPPLIER"],
    ],
  );
  assert.equal(
    (await call("GET", `/contracts/${data.id}/comments`, stranger)).status,
    404,
  );
});

test("comments: empty text 400, closed once agreed (409 CONTRACT_LOCKED)", async () => {
  const data = await readyDraft();
  const add = (text) =>
    call("POST", `/contracts/${data.id}/comments`, owner, { text });
  assert.equal((await add("   ")).status, 400);

  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, owner, "CONFIRM", 2);
  await move(data.id, supplier, "CONFIRM", 2);
  const closed = await add("Còn một ý");
  assert.equal(closed.status, 409);
  assert.equal((await closed.json()).code, "CONTRACT_LOCKED");
});

// Outbox (task 9): events are written with the step, for the relay to publish.
const outboxOf = (contractId) =>
  (JSON.parse(readFileSync(join(dataDir, "records.json"), "utf8")).outbox ?? [])
    .map((row) => row.event)
    .filter((event) => event.subject.id === contractId);

test("SUBMIT_REVIEW: the approval policy's roles must be held by buyer members", async () => {
  const { data } = await (await create({ signers })).json();
  const policy = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    approvalPolicy: "FINANCE_PLUS_OWNER",
  });
  assert.equal(policy.status, 200, JSON.stringify(await policy.clone().json()));
  const saved = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 2,
    members: team(),
  });
  assert.equal(saved.status, 200);
  const missing = await move(data.id, owner, "SUBMIT_REVIEW", 3);
  assert.equal(missing.status, 422);
  const body = await missing.json();
  assert.ok(
    body.errors.some(
      (e) => e.field === "members" && e.code === "APPROVAL_ROLE_MISSING",
    ),
    JSON.stringify(body),
  );

  const withFinance = team();
  withFinance[1].role = "FINANCE_APPROVER";
  await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 3,
    members: withFinance,
  });
  const sent = await move(data.id, owner, "SUBMIT_REVIEW", 4);
  assert.equal(sent.status, 200, JSON.stringify(await sent.clone().json()));
});

test("SUBMIT_REVIEW writes contract.review_requested to the outbox", async () => {
  const data = await readyDraft();
  assert.deepEqual(outboxOf(data.id), [], "a draft publishes nothing");
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  const events = outboxOf(data.id);
  assert.deepEqual(
    events.map((e) => [e.type, e.source, e.organizationId, e.data]),
    [
      [
        "contract.review_requested",
        "contract",
        "B010",
        { contractId: data.id, partyId: "S015", recipientIds: ["u-supplier"] },
      ],
    ],
  );
  assert.equal(events[0].actor.id, "u-owner");
});

test("a refused step writes no event", async () => {
  const { data } = await (await create({ signers })).json();
  const res = await move(data.id, owner, "SUBMIT_REVIEW", 1);
  assert.equal(res.status, 422);
  assert.deepEqual(outboxOf(data.id), []);
});

test("the last CONFIRM writes contract.agreed once; UNLOCK writes nothing", async () => {
  const data = await readyDraft();
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, owner, "CONFIRM", 2);
  assert.deepEqual(
    outboxOf(data.id).map((e) => e.type),
    ["contract.review_requested"],
    "one party is not an agreement",
  );
  await move(data.id, supplier, "CONFIRM", 2);
  await move(data.id, owner, "LOCK", 2);
  // Signing undoes its lock on its own route (compensation of saga S1).
  const unlocked = await internal(
    data.id,
    { action: "UNLOCK", version: 2 },
    undefined,
    "test-saga-agreed:UNLOCK",
  );
  assert.equal(unlocked.status, 200);
  const events = outboxOf(data.id);
  assert.deepEqual(
    events.map((e) => e.type),
    ["contract.review_requested", "contract.agreed"],
  );
  assert.deepEqual(events[1].data, {
    contractId: data.id,
    recipientIds: team()
      .filter((m) => m.userId !== "u-supplier")
      .map((m) => m.userId),
  });
  assert.equal(events[1].actor.id, "u-supplier");
});

test("GET package: the agreed terms in the package's shape, members only", async () => {
  const data = await readyDraft();
  const early = await call("GET", `/contracts/${data.id}/package`, owner);
  assert.equal(early.status, 409, "the terms may still change");
  assert.equal((await early.json()).code, "CONTRACT_NOT_AGREED");

  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, owner, "CONFIRM", 2);
  await move(data.id, supplier, "CONFIRM", 2);

  const res = await call("GET", `/contracts/${data.id}/package`, supplier);
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const terms = (await res.json()).data;
  assert.equal(terms.contract.id, data.id);
  assert.equal(terms.contract.valueVnd, "934570000");
  assert.equal(terms.contract.legalProfile, "COMMERCIAL");
  assert.deepEqual(terms.parties, {
    buyer: { id: "B010", name: "Nova An Business JSC" },
    supplier: { id: "S015", name: "Phú Minh Technology JSC" },
  });
  const total = terms.milestones.reduce(
    (sum, m) => sum + BigInt(m.plannedVnd),
    0n,
  );
  assert.equal(String(total), terms.contract.valueVnd);
  assert.ok(
    terms.members.some(
      (m) =>
        m.userId === "u-supplier" &&
        m.duty === "EXECUTOR" &&
        m.milestones.join() === "2,4",
    ),
  );

  const hidden = await call("GET", `/contracts/${data.id}/package`, stranger);
  assert.equal(hidden.status, 404);
  assert.equal((await hidden.json()).code, "RECORD_NOT_FOUND");
});

test("rule releases follow the contract type even with a generic signing-order template", async () => {
  for (const [type, ruleSetId] of Object.entries({
    GOODS_SUPPLY: "R_GOODS_STD",
    SERVICES: "R_SERVICE_STD",
    SOFTWARE_IMPLEMENTATION: "R_SOFTWARE_STD",
    MAINTENANCE: "R_MAINTENANCE_STD",
  })) {
    const res = await create({ type });
    assert.equal(res.status, 201);
    const contract = (await res.json()).data;
    assert.equal(contract.ruleSetId, ruleSetId);
    assert.equal(contract.ruleSetVersion, "1.0.0");
    assert.equal(contract.templateSnapshot.ruleSetId, ruleSetId);
  }
});

test("draft rule selection validates shape, known options and type compatibility", async () => {
  for (const ruleSetId of [
    null,
    "",
    42,
    "invalid id",
    " R_SERVICE_STD",
    "x".repeat(61),
  ]) {
    const res = await create({ ruleSetId });
    assert.equal(res.status, 400, JSON.stringify(ruleSetId));
    assert.ok(
      (await res.json()).errors.some((error) => error.field === "ruleSetId"),
    );
  }
  for (const ruleSetId of ["R_UNKNOWN", "R_SERVICE_STD"]) {
    const res = await create({ ruleSetId });
    assert.equal(res.status, 422);
    assert.ok(
      (await res.json()).errors.some(
        (error) =>
          error.field === "ruleSetId" && error.code === "INVALID_OPTION",
      ),
    );
  }
  const selected = await create({
    type: "SERVICES",
    ruleSetId: "R_SERVICE_STD",
  });
  assert.equal(selected.status, 201);
  assert.equal((await selected.json()).data.ruleSetId, "R_SERVICE_STD");
  const spoofed = await create({
    ruleSetVersion: "9.0.0",
    buyerName: "Forged",
  });
  assert.equal(spoofed.status, 400);
});

test("editing type updates the rule release and invalid draft selection does not consume the version", async () => {
  const { data } = await (await create()).json();
  const invalid = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    ruleSetId: "R_UNKNOWN",
  });
  assert.equal(invalid.status, 422);
  const updated = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    type: "SERVICES",
    ruleSetId: "R_SERVICE_STD",
  });
  assert.equal(updated.status, 200);
  const after = (await updated.json()).data;
  assert.equal(after.ruleSetId, "R_SERVICE_STD");
  assert.equal(after.ruleSetVersion, "1.0.0");
  assert.equal(after.version, 2);
});

test("supplier names are draft metadata; changing suppliers cannot retain the previous name", async () => {
  const { data } = await (
    await create({ supplierName: "Phú Minh Technology JSC" })
  ).json();
  assert.equal(data.buyerName, "Nova An Business JSC");
  assert.equal(data.supplierName, "Phú Minh Technology JSC");
  const changed = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    supplierId: "S016",
  });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).data.supplierName, null);
  for (const supplierName of [null, "  ", 42])
    assert.equal((await create({ supplierName })).status, 400);
});

test("package keeps only schema fields while detail retains the payment and display metadata", async () => {
  const data = await readyDraft();
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, supplier, "CONFIRM", 2);
  await move(data.id, owner, "CONFIRM", 2);
  const terms = (
    await (await call("GET", `/contracts/${data.id}/package`, owner)).json()
  ).data;
  assert.deepEqual(terms.ruleSet, { id: "R_GOODS_STD", version: "1.0.0" });
  assert.equal(terms.parties.supplier.name, "Phú Minh Technology JSC");
  assert.equal("paymentTermDays" in terms.contract, false);
  assert.equal("latePaymentRatePct" in terms.contract, false);
  assert.ok(terms.milestones.every((milestone) => !("name" in milestone)));
  assert.equal("packageMetadata" in terms, false);
  const detail = (
    await (await call("GET", `/contracts/${data.id}`, owner)).json()
  ).data;
  assert.equal(detail.packageMetadata.paymentTermDays, 30);
  assert.equal(detail.packageMetadata.latePaymentRatePct, "10.00");
  assert.equal(
    detail.packageMetadata.milestones[0].name,
    detail.milestones[0].name,
  );
  const frozen = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    ruleSetId: "R_GOODS_STD",
  });
  assert.equal(frozen.status, 409);
  assert.equal((await frozen.json()).code, "CONTRACT_LOCKED");
});

// The contract file and appendices signing stores (POST /documents): contract keeps the references.
test("PATCH keeps the contract file and appendices; signing reads documentId", async () => {
  const { data } = await (await create()).json();
  const file = { id: "doc-1", name: "hop-dong.pdf", kind: "PDF", size: 1024 };
  const res = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    document: file,
    appendices: [
      { id: "doc-2", name: "phu-luc.docx", kind: "DOCX", size: 2048 },
    ],
  });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const saved = (await res.json()).data;
  assert.deepEqual(saved.document, file);
  assert.equal(saved.documentId, "doc-1");
  assert.equal(saved.appendices.length, 1);

  // Other edits keep them; null removes the file.
  const cleared = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    document: null,
  });
  const after = (await cleared.json()).data;
  assert.equal(after.document, null);
  assert.equal(after.documentId, null);
  assert.equal(after.appendices.length, 1);
});

test("PATCH refuses a file that is not PDF or DOCX, and too many appendices", async () => {
  const { data } = await (await create()).json();
  const wrongKind = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    document: { id: "doc-1", name: "a.exe", kind: "EXE", size: 10 },
  });
  assert.equal(wrongKind.status, 400);
  const tooMany = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 1,
    appendices: Array.from({ length: 21 }, (_, i) => ({
      id: `doc-${i}`,
      name: `pl-${i}.pdf`,
      kind: "PDF",
      size: 1,
    })),
  });
  assert.equal(tooMany.status, 400);
});

test("PATCH switches the template of a draft and copies it again", async () => {
  const { data } = await (
    await create({
      signers: [
        { party: "BUYER", userId: "u-owner" },
        { party: "SUPPLIER", userId: "u-supplier" },
      ],
    })
  ).json();
  // The same signing order keeps the signers; another order clears them for step 3.
  const res = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: data.version,
    templateId: "SUPPLIER_FIRST",
    templateVersion: 1,
  });
  assert.equal(res.status, 200);
  const switched = (await res.json()).data;
  assert.equal(switched.templateId, "SUPPLIER_FIRST");
  assert.equal(switched.templateSnapshot.name, "Nhà cung cấp ký trước");
  assert.equal(
    switched.templateSnapshot.signerRoles,
    "SUPPLIER;CONTRACT_OWNER",
  );
  assert.equal(switched.templateSnapshot.ruleSetId, "R_GOODS_STD");
  assert.deepEqual(switched.signers, []);
  assert.equal(switched.version, data.version + 1);
  // The terms and milestones the drafter set stay.
  assert.equal(switched.title, data.title);
  assert.equal(switched.milestones.length, data.milestones.length);

  const again = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: switched.version,
    templateId: "SUPPLIER_FIRST",
    title: "Đổi tên thôi",
  });
  const kept = (await again.json()).data;
  assert.equal(kept.templateId, "SUPPLIER_FIRST");
  assert.equal(kept.title, "Đổi tên thôi");
});

test("PATCH refuses a template that is not active or changed since read (409)", async () => {
  const { data } = await (await create()).json();
  const unknown = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: data.version,
    templateId: "NO_SUCH_TEMPLATE",
  });
  assert.equal(unknown.status, 409);
  assert.equal((await unknown.json()).code, "CONTRACT_TEMPLATE_UNAVAILABLE");
  const stale = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: data.version,
    templateId: "THREE_PARTY",
    templateVersion: 99,
  });
  assert.equal(stale.status, 409);
  // Nothing was written: the version read still works.
  const ok = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: data.version,
    templateId: "THREE_PARTY",
  });
  assert.equal(ok.status, 200);
});

// A finished draft goes straight to signing, no review round (agreed 2026-12-04).
/** A ready draft whose terms name the supplier, as the web sends them before signing. */
const namedDraft = async () => {
  const { data } = await (
    await create({ signers, supplierName: "Phú Minh Technology JSC" })
  ).json();
  const res = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members: team(),
  });
  return (await res.json()).data;
};
test("SEND_TO_SIGN: a ready draft is agreed at once, the supplier sees it, contract.agreed", async () => {
  const data = await namedDraft();
  const supplierMove = await move(data.id, supplier, "SEND_TO_SIGN", 2);
  assert.equal(supplierMove.status, 404, "the supplier cannot see a draft");
  const res = await move(data.id, owner, "SEND_TO_SIGN", 2);
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const after = (await res.json()).data;
  assert.equal(after.state, "AGREED");
  assert.deepEqual(after.confirmations, []);
  const pkg = await call("GET", `/contracts/${data.id}/package`, owner);
  assert.equal(pkg.status, 200, "the package names both parties");
  assert.equal(
    (await call("GET", `/contracts/${data.id}`, supplier)).status,
    200,
  );
  assert.deepEqual(
    outboxOf(data.id).map((e) => [e.type, e.data]),
    [
      [
        "contract.agreed",
        {
          contractId: data.id,
          recipientIds: team()
            .filter((m) => m.userId !== "u-owner")
            .map((m) => m.userId),
        },
      ],
    ],
  );
  const lock = await move(data.id, owner, "LOCK", 2);
  assert.equal(lock.status, 200, "signing may open a session");
});

test("SEND_TO_SIGN checks the draft like SUBMIT_REVIEW, and needs the supplier's name", async () => {
  const { data } = await (await create({ signers })).json();
  const res = await move(data.id, owner, "SEND_TO_SIGN", 1);
  assert.equal(res.status, 422);
  assert.deepEqual(outboxOf(data.id), []);

  const unnamed = await readyDraft();
  const refused = await move(unnamed.id, owner, "SEND_TO_SIGN", 2);
  assert.equal(refused.status, 422);
  assert.ok(
    (await refused.json()).errors.some(
      (e) => e.field === "supplierName" && e.code === "REQUIRED",
    ),
  );
});

// BR-A07 by role over HTTP: under one-person approval the contract owner carries out milestone 1,
// so nobody else would approve it; SEND_TO_SIGN runs the review checks and refuses it.
test("SEND_TO_SIGN refuses a draft whose only approver carries out a milestone (SELF_APPROVAL)", async () => {
  const { data } = await (
    await create({ signers, supplierName: "Phú Minh Technology JSC" })
  ).json();
  assert.equal(data.approvalPolicy, "SINGLE_BUYER_APPROVAL");
  const members = team();
  members[0].duties = [duty(1, "EXECUTOR"), duty(2, "APPROVER")];
  members[1].duties = [duty(3, "EXECUTOR")];
  members[1].eventTypes = ["ACCEPTANCE"];
  members[0].eventTypes = ["CONTRACT_SIGNED"];
  const put = await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members,
  });
  assert.equal(put.status, 200, JSON.stringify(await put.clone().json()));
  const res = await move(data.id, owner, "SEND_TO_SIGN", 2);
  assert.equal(res.status, 422, JSON.stringify(await res.clone().json()));
  assert.deepEqual((await res.json()).errors, [
    { field: "milestones.0", code: "SELF_APPROVAL" },
  ]);
  assert.deepEqual(outboxOf(data.id), []);
});

test("REOPEN: the buyer takes an agreed contract back to a draft, hidden from the supplier", async () => {
  const data = await namedDraft();
  await move(data.id, owner, "SEND_TO_SIGN", 2);
  const refused = await move(data.id, supplier, "REOPEN", 2);
  assert.equal(refused.status, 403);
  const res = await move(data.id, owner, "REOPEN", 2);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.state, "DRAFT");
  assert.equal(
    (await call("GET", `/contracts/${data.id}`, supplier)).status,
    404,
  );
  const edit = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 2,
    title: "Sửa sau khi mở lại",
  });
  assert.equal(edit.status, 200, "the terms may change again");

  const resent = await move(data.id, owner, "SEND_TO_SIGN", 3);
  assert.equal(resent.status, 200, JSON.stringify(await resent.clone().json()));
  const lock = await move(data.id, owner, "LOCK", 3);
  assert.equal(lock.status, 200);
  const signing = await move(data.id, owner, "REOPEN", 3);
  assert.equal(signing.status, 409, "not while a session holds it");
  assert.equal((await signing.json()).code, "INVALID_TRANSITION");
  const held = await call("GET", `/contracts/${data.id}`, owner);
  assert.equal((await held.json()).data.state, "SIGNING");
});

test("above 1 billion VND a draft needs two approvers on each payment", async () => {
  const weak = await create({ valueVnd: "1500000000" });
  assert.equal(weak.status, 422, JSON.stringify(await weak.clone().json()));
  assert.deepEqual((await weak.json()).errors, [
    { field: "approvalPolicy", code: "APPROVAL_POLICY_TOO_WEAK" },
  ]);
  const auto = await create({
    valueVnd: "1500000000",
    approvalPolicy: "AUTO_IF_ALL_CONDITIONS",
  });
  assert.equal(auto.status, 422);

  // Exactly 1 billion (the seed templates' default) keeps one approver.
  assert.equal((await create({ valueVnd: "1000000000" })).status, 201);
  const strong = await create({
    valueVnd: "1500000000",
    approvalPolicy: "DUAL_APPROVAL",
  });
  assert.equal(strong.status, 201);

  // Raising the value of a one-approver draft above the line is refused too.
  const small = (await (await create()).json()).data;
  const raised = await call("PATCH", `/contracts/${small.id}`, owner, {
    version: small.version,
    valueVnd: "3000000000",
  });
  assert.equal(raised.status, 422);
  assert.equal(
    (await raised.json()).errors[0].code,
    "APPROVAL_POLICY_TOO_WEAK",
  );
});

test("terms beyond the company's fallback need a legal reviewer's approval before signature", async () => {
  const short = { paymentTermDays: 10, latePaymentRatePct: "0.05" };
  const { data } = await (
    await create({ signers, supplierName: "Phú Minh Technology JSC", ...short })
  ).json();
  await call("PUT", `/contracts/${data.id}/members`, owner, {
    version: 1,
    members: team(),
  });
  const read = async (token = owner) =>
    (await (await call("GET", `/contracts/${data.id}`, token)).json()).data;
  const before = await read();
  assert.equal(before.deviationRequired, true);
  assert.deepEqual(
    before.termWarnings.map((w) => [w.field, w.verdict]),
    [["paymentTermDays", "UNACCEPTABLE"]],
  );
  assert.equal(before.deviationReview, null);
  assert.deepEqual(before.deviationReviews, []);
  // The tiers the draft started with are kept on it.
  assert.equal(before.approvalTiers.length, 2);

  const refused = await move(data.id, owner, "SEND_TO_SIGN", 2);
  assert.equal(refused.status, 422);
  assert.deepEqual(
    (await refused.json()).errors.find((e) => e.field === "deviationApproval"),
    { field: "deviationApproval", code: "DEVIATION_APPROVAL_REQUIRED" },
  );

  const review = (token, version, decision, note) =>
    call("POST", `/contracts/${data.id}/deviation-review`, token, {
      version,
      decision,
      ...(note ? { note } : {}),
    });
  const approve = (token, version, note) =>
    review(token, version, "APPROVE", note);
  // Only a legal reviewer (or the controller) of the buyer, at the version read.
  const byOwner = await approve(owner, 2);
  assert.equal(byOwner.status, 403);
  assert.equal((await approve(finance, 2)).status, 403);
  assert.equal((await approve(colleague, 1)).status, 409);
  // A rejection says why; it keeps the draft from signature.
  const bare = await review(colleague, 2, "REJECT");
  assert.equal(bare.status, 422);
  assert.deepEqual((await bare.json()).errors, [
    { field: "note", code: "REASON_REQUIRED" },
  ]);
  const rejected = await review(colleague, 2, "REJECT", "Hạn 10 ngày quá ngắn");
  assert.equal(rejected.status, 200);
  const no = (await rejected.json()).data;
  assert.equal(no.deviationReview.decision, "REJECTED");
  assert.equal(no.deviationReview.note, "Hạn 10 ngày quá ngắn");
  assert.equal((await move(data.id, owner, "SEND_TO_SIGN", 3)).status, 422);
  const approved = await approve(colleague, 3, "Nhà cung cấp độc quyền");
  assert.equal(
    approved.status,
    200,
    JSON.stringify(await approved.clone().json()),
  );
  const after = (await approved.json()).data;
  assert.equal(after.version, 4);
  assert.deepEqual(
    after.deviationReviews.map((r) => r.decision),
    ["REJECTED", "APPROVED"],
  );
  assert.deepEqual(
    {
      decision: after.deviationReview.decision,
      note: after.deviationReview.note,
      terms: after.deviationReview.terms,
      current: after.deviationReview.current,
    },
    {
      decision: "APPROVED",
      note: "Nhà cung cấp độc quyền",
      terms: [{ field: "paymentTermDays", actual: "10" }],
      current: true,
    },
  );

  // A term changed after the approval needs approving again.
  const edited = await call("PATCH", `/contracts/${data.id}`, owner, {
    version: 4,
    paymentTermDays: 12,
  });
  assert.equal(edited.status, 200);
  assert.equal((await read()).deviationReview.current, false);
  assert.equal((await move(data.id, owner, "SEND_TO_SIGN", 5)).status, 422);
  assert.equal((await approve(colleague, 5)).status, 200);
  const sent = await move(data.id, owner, "SEND_TO_SIGN", 6);
  assert.equal(sent.status, 200, JSON.stringify(await sent.clone().json()));
  assert.equal((await sent.json()).data.state, "AGREED");
  // The approval is the buyer's own business: the supplier never sees it.
  const seen = await read(supplier);
  assert.equal(seen.deviationReview, undefined);
  assert.equal(seen.deviationReviews, undefined);
  assert.equal(seen.termWarnings, undefined);
});

test("a drafter cannot approve their own deviations; a draft with none has nothing to approve", async () => {
  const mine = (
    await (
      await create(
        { paymentTermDays: 10, latePaymentRatePct: "0.05" },
        colleague,
      )
    ).json()
  ).data;
  const self = await call(
    "POST",
    `/contracts/${mine.id}/deviation-review`,
    colleague,
    { version: 1, decision: "APPROVE" },
  );
  assert.equal(self.status, 403);
  assert.equal((await self.json()).code, "DEVIATION_SELF_APPROVAL");
  // The legal reviewer sees a draft once a member of it.
  const fine = await namedDraft();
  const none = await call(
    "POST",
    `/contracts/${fine.id}/deviation-review`,
    colleague,
    { version: fine.version, decision: "APPROVE" },
  );
  assert.equal(none.status, 409);
  assert.equal((await none.json()).code, "NO_DEVIATION");
});

test("internal signing: guarded minimal read, restricted actions, version, replay and audit", async () => {
  const data = await readyDraft();
  for (const key of ["", "short", "wrong-signing-contract-key-000000000000"])
    assert.equal((await internal(data.id, undefined, key)).status, 401);
  const read = await internal(data.id);
  assert.equal(read.status, 200);
  assert.deepEqual((await read.json()).data, {
    id: data.id,
    state: "DRAFT",
    version: 2,
  });
  assert.equal((await internal("missing-contract")).status, 404);
  const forbidden = await internal(data.id, { action: "LOCK", version: 2 });
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).code, "SIGNING_ACTION_FORBIDDEN");
  assert.equal(
    (await internal(data.id, { action: "UNKNOWN", version: 2 })).status,
    403,
  );
  assert.equal(
    (await internal(data.id, { action: "ACTIVATE", version: 2 })).status,
    409,
  );
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, owner, "CONFIRM", 2);
  await move(data.id, supplier, "CONFIRM", 2);
  await move(data.id, owner, "LOCK", 2);
  const stale = await internal(data.id, { action: "ACTIVATE", version: 1 });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "VERSION_CONFLICT");
  assert.equal(
    (await internal(data.id, { action: "ACTIVATE", version: 2 }, undefined, ""))
      .status,
    400,
  );
  const response = await internal(data.id, { action: "ACTIVATE", version: 2 });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, {
    id: data.id,
    state: "ACTIVE",
    version: 2,
  });
  const replay = await internal(data.id, { action: "ACTIVATE", version: 2 });
  assert.equal(replay.status, 200);
  assert.equal(replay.headers.get("Idempotent-Replayed"), "true");
  assert.equal(
    (await internal(data.id, { action: "UNLOCK", version: 2 })).status,
    422,
  );
  assert.equal(
    (
      await internal(
        data.id,
        { action: "UNLOCK", version: 2 },
        undefined,
        "test-saga:UNLOCK",
      )
    ).status,
    409,
  );
  const audit = JSON.parse(
    readFileSync(join(dataDir, "records.json"), "utf8"),
  ).audit;
  assert.equal(
    audit.filter((x) => x.recordId === data.id && x.action === "ACTIVATE")
      .length,
    1,
  );
  assert.equal(
    audit.find((x) => x.recordId === data.id && x.action === "ACTIVATE")
      .actorId,
    "service:signing",
  );
});

test("internal UNLOCK uses the same compensation without publishing another agreement", async () => {
  const data = await readyDraft();
  await move(data.id, owner, "SUBMIT_REVIEW", 2);
  await move(data.id, owner, "CONFIRM", 2);
  await move(data.id, supplier, "CONFIRM", 2);
  await move(data.id, owner, "LOCK", 2);
  const count = outboxOf(data.id).length;
  const response = await internal(
    data.id,
    { action: "UNLOCK", version: 2 },
    undefined,
    "compensate:UNLOCK",
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.state, "AGREED");
  assert.equal(outboxOf(data.id).length, count);
});
