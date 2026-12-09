// A supplier with no account yet (pendingSupplier): the draft keeps it, cannot go to the supplier,
// and is linked when a company with the same tax code registers (organization.registered).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BaseService,
  MemoryBus,
  newEvent,
  Repository,
} from "../../packages/nest-common/dist/index.js";
import { ContractsService } from "../dist/contracts/contracts.service.js";
import {
  ORGANIZATION_REGISTERED,
  SupplierLinkService,
  taxKey,
} from "../dist/contracts/supplier-link.js";
import { TemplatesService } from "../dist/templates/templates.service.js";
import { CatalogService } from "../dist/templates/catalog.js";

let dir, repo, contracts, links, bus;
const owner = {
  id: "owner",
  displayName: "Owner",
  role: "CONTRACT_OWNER",
  organizationId: "B010",
  roleChipOrganization: "Nova An Business JSC",
  permissions: [],
};
const pending = {
  name: "Công ty TNHH Nội thất An Phát",
  taxCode: "0312345678",
};
const input = (overrides = {}) => ({
  templateId: "BUYER_FIRST",
  templateVersion: 1,
  title: "Thiết kế nội thất",
  type: "SERVICES",
  pendingSupplier: pending,
  valueVnd: "934567890",
  startDate: "2026-12-01",
  endDate: "2027-06-30",
  ...overrides,
});
const registered = (data, source = "identity") =>
  newEvent({
    type: ORGANIZATION_REGISTERED,
    source,
    subject: { resource: "organizations", id: data.organizationId },
    organizationId: data.organizationId,
    data: { kind: "SUPPLIER", ...data },
  });
const refusalOf = async (promise) => {
  const error = await promise.then(
    () => assert.fail("expected 422"),
    (e) => e,
  );
  assert.equal(error.getStatus(), 422);
  return error.getResponse();
};
const problemsOf = async (promise) => (await refusalOf(promise)).errors;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "contract-supplier-link-"));
  Object.assign(process.env, {
    DATA_DIR: dir,
    STORAGE_DRIVER: "file",
    REPO_ROOT: fileURLToPath(new URL("../..", import.meta.url)),
  });
  repo = new Repository();
  await repo.init();
  const templates = new TemplatesService(repo, new CatalogService(repo));
  await templates.seed();
  contracts = new ContractsService(repo, new BaseService(repo), templates);
  links = new SupplierLinkService(repo);
  bus = new MemoryBus();
  await links.subscribe(bus);
});
afterEach(async () => {
  await repo.onModuleDestroy();
  await rm(dir, { recursive: true, force: true });
});

test("tax codes are compared by their digits", () => {
  assert.equal(taxKey("0312345678-001"), taxKey("0312345678001"));
  assert.equal(taxKey(" 0312 345 678 "), "0312345678");
  assert.equal(taxKey(null), "");
});

test("a draft keeps a supplier with no account: its name and tax code; no supplierId", async () => {
  const created = await contracts.create(owner, input());
  assert.equal(created.supplierId, null);
  assert.equal(created.supplierName, pending.name);
  assert.deepEqual(created.pendingSupplier, {
    name: pending.name,
    taxCode: "0312345678",
  });
});

test("a draft needs a supplier company or a pending one", async () => {
  const errors = await problemsOf(
    contracts.create(owner, input({ pendingSupplier: undefined })),
  );
  assert.deepEqual(
    errors.filter((e) => e.field === "supplierId"),
    [{ field: "supplierId", code: "REQUIRED" }],
  );
});

test("a supplier company given wins over a pending one", async () => {
  const created = await contracts.create(
    owner,
    input({ supplierId: "S015", supplierName: "Phú Minh Technology JSC" }),
  );
  assert.equal(created.supplierId, "S015");
  assert.equal(created.pendingSupplier, null);
});

test("review and signing are refused until the supplier has an account", async () => {
  const created = await contracts.create(owner, input());
  for (const action of ["SEND_TO_SIGN", "SUBMIT_REVIEW"]) {
    const { message, errors } = await refusalOf(
      contracts.transition(owner, created.id, { action, version: 1 }),
    );
    // It leads the other problems: no edit of the draft fixes it.
    assert.equal(message, "SUPPLIER_NOT_REGISTERED", action);
    assert.ok(
      errors.some(
        (e) => e.field === "supplierId" && e.code === "SUPPLIER_NOT_REGISTERED",
      ),
      action,
    );
  }
});

test("PATCH: picking a company drops the pending supplier, naming one drops the company", async () => {
  const created = await contracts.create(owner, input());
  const picked = await contracts.update(owner, created.id, {
    version: 1,
    supplierId: "S015",
  });
  assert.equal(picked.supplierId, "S015");
  assert.equal(picked.pendingSupplier, null);
  assert.equal(picked.supplierName, null, "the old name is not the company's");

  const named = await contracts.update(owner, created.id, {
    version: 2,
    pendingSupplier: { name: "Công ty B", taxCode: "0101234567-002" },
  });
  assert.equal(named.supplierId, null);
  assert.equal(named.supplierName, "Công ty B");
  assert.deepEqual(named.pendingSupplier, {
    name: "Công ty B",
    taxCode: "0101234567-002",
  });
});

test("organization.registered links the open drafts with that tax code, once", async () => {
  const waiting = await contracts.create(owner, input());
  const other = await contracts.create(
    owner,
    input({ pendingSupplier: { name: "Khác", taxCode: "0109999999" } }),
  );
  const event = registered({
    organizationId: "org-anphat",
    name: "An Phát",
    taxCode: "0312345678",
  });
  await bus.publish(event);
  await bus.publish(event); // at-least-once delivery: the same event again

  const linked = await contracts.get(owner, waiting.id);
  assert.equal(linked.supplierId, "org-anphat");
  assert.equal(linked.pendingSupplier, null);
  assert.equal(linked.supplierName, pending.name, "the typed name stays");
  assert.equal(linked.version, 2, "raised once, so older edits read again");
  const untouched = await contracts.get(owner, other.id);
  assert.equal(untouched.supplierId, null);

  const audit = (await repo.list("audit")).filter(
    (entry) => entry.action === "LINK_SUPPLIER",
  );
  assert.deepEqual(
    audit.map((entry) => [entry.recordId, entry.organizationId]),
    [[waiting.id, "B010"]],
  );
});

/** Whether the consumer handled `event` to the end: it is marked processed only after its handler returned. */
const processed = async (event) =>
  (await repo.list("processed-messages")).some(
    (m) => m.id === `contract.organizations:${event.id}`,
  );

// MemoryBus swallows a handler that throws, so each refusal is checked to be handled cleanly.
test("a company is never linked as its own supplier, nor from another source", async () => {
  const created = await contracts.create(owner, input());
  assert.deepEqual(
    await links.link({
      organizationId: "B010",
      name: "Nova",
      taxCode: "0312345678",
    }),
    [],
  );
  const own = registered({
    organizationId: "B010",
    name: "Nova",
    taxCode: "0312345678",
  });
  const foreign = registered(
    { organizationId: "org-x", name: "X", taxCode: "0312345678" },
    "contract",
  );
  await bus.publish(own);
  await bus.publish(foreign);
  assert.equal(await processed(own), true);
  assert.equal(await processed(foreign), true);
  assert.deepEqual(
    await links.link({ organizationId: "org-y", name: "Y", taxCode: null }),
    [],
  );
  assert.equal((await contracts.get(owner, created.id)).supplierId, null);
});

// Only DRAFT and CHANGES_REQUESTED may still change their supplier.
test("a cancelled draft waiting for a supplier is not linked", async () => {
  const created = await contracts.create(owner, input());
  const cancelled = await contracts.transition(owner, created.id, {
    action: "CANCEL",
    version: 1,
  });
  assert.equal(cancelled.state, "CANCELLED");
  assert.deepEqual(
    await links.link({
      organizationId: "org-anphat",
      name: "An Phát",
      taxCode: "0312345678",
    }),
    [],
  );
  const after = await contracts.get(owner, created.id);
  assert.equal(after.supplierId, null);
  assert.deepEqual(after.pendingSupplier, pending);
});

// registeredData needs the company's name: an event without one is consumed and ignored.
test("an organization.registered event without a name is ignored", async () => {
  const created = await contracts.create(owner, input());
  const event = newEvent({
    type: ORGANIZATION_REGISTERED,
    source: "identity",
    subject: { resource: "organizations", id: "org-anphat" },
    organizationId: "org-anphat",
    data: {
      kind: "SUPPLIER",
      organizationId: "org-anphat",
      taxCode: "0312345678",
    },
  });
  await bus.publish(event);
  assert.equal(await processed(event), true);
  assert.equal((await contracts.get(owner, created.id)).supplierId, null);
});
