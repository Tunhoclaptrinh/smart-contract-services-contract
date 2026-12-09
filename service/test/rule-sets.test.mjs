import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Repository,
  BaseService,
} from "../../packages/nest-common/dist/index.js";
import { ContractsService } from "../dist/contracts/contracts.service.js";
import { TemplatesService } from "../dist/templates/templates.service.js";
import { CatalogService } from "../dist/templates/catalog.js";
import { configuredRuleSet } from "../dist/templates/rule-sets.js";

let dir, repo, templates, contracts;
const owner = {
  id: "owner",
  role: "CONTRACT_OWNER",
  organizationId: "B010",
  roleChipOrganization: "Nova An Business JSC",
  permissions: [],
};
const input = (overrides = {}) => ({
  templateId: "BUYER_FIRST",
  templateVersion: 1,
  title: "Reviewed services",
  type: "SERVICES",
  supplierId: "S015",
  supplierName: "Phú Minh Technology JSC",
  valueVnd: "934567890",
  startDate: "2026-12-01",
  endDate: "2027-06-30",
  ...overrides,
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "contract-rules-"));
  Object.assign(process.env, {
    DATA_DIR: dir,
    STORAGE_DRIVER: "file",
    REPO_ROOT: fileURLToPath(new URL("../..", import.meta.url)),
  });
  repo = new Repository();
  await repo.init();
  templates = new TemplatesService(repo, new CatalogService(repo));
  await templates.seed();
  contracts = new ContractsService(repo, new BaseService(repo), templates);
});
afterEach(async () => {
  await repo.onModuleDestroy();
  await rm(dir, { recursive: true, force: true });
});
const agree = (id) =>
  repo.mutate("contract-drafts", (rows) => {
    rows.find((row) => row.id === id).state = "AGREED";
  });

test("every signing-order and workflow template declares its rule release", async () => {
  for (const resource of ["contract-templates", "milestone-templates"]) {
    for (const row of await repo.list(resource)) {
      assert.match(
        row.ruleSetId,
        /^R_(GOODS|SERVICE|SOFTWARE|MAINTENANCE)_STD$/,
      );
      assert.equal(row.ruleSetVersion, "1.0.0");
    }
  }
});

test("an older contract without rule fields infers the release from its type template", async () => {
  const created = await contracts.create(owner, input());
  await agree(created.id);
  await repo.mutate("contract-drafts", (rows) => {
    const row = rows.find((row) => row.id === created.id);
    delete row.ruleSetId;
    delete row.ruleSetVersion;
    delete row.templateSnapshot.ruleSetId;
    delete row.templateSnapshot.ruleSetVersion;
  });
  const before = await repo.list("contract-drafts");
  const pkg = await contracts.packageTerms(owner, created.id);
  assert.deepEqual(pkg.ruleSet, { id: "R_SERVICE_STD", version: "1.0.0" });
  assert.equal(
    (await contracts.get(owner, created.id)).ruleSetId,
    "R_SERVICE_STD",
  );
  assert.deepEqual(
    await repo.list("contract-drafts"),
    before,
    "GET does not rewrite historical terms",
  );
});

test("an older contract uses its selected custom template release rather than the generic workflow", async () => {
  await repo.mutate("contract-templates", (rows) =>
    rows.push({
      ...rows[0],
      id: "SERVICE_REVIEWED",
      organizationId: "B010",
      contractType: "SERVICES",
      ruleSetId: "R_SERVICE_STD",
      ruleSetVersion: "2.1.0",
    }),
  );
  const created = await contracts.create(
    owner,
    input({ templateId: "SERVICE_REVIEWED" }),
  );
  await agree(created.id);
  await repo.mutate("contract-drafts", (rows) => {
    const row = rows.find((row) => row.id === created.id);
    delete row.ruleSetId;
    delete row.ruleSetVersion;
    delete row.templateSnapshot.ruleSetId;
    delete row.templateSnapshot.ruleSetVersion;
  });
  assert.deepEqual((await contracts.packageTerms(owner, created.id)).ruleSet, {
    id: "R_SERVICE_STD",
    version: "2.1.0",
  });
});

test("an agreed contract keeps its rule release when its type moves to a new one; a new draft follows the type", async () => {
  const created = await contracts.create(owner, input());
  await agree(created.id);
  // The type names its release now (`contract-types`); a new draft follows it, a frozen one not.
  await repo.mutate("contract-types", (rows) => {
    rows.find((row) => row.id === "SERVICES").ruleSetVersion = "2.0.0";
  });
  assert.deepEqual((await contracts.packageTerms(owner, created.id)).ruleSet, {
    id: "R_SERVICE_STD",
    version: "1.0.0",
  });
  await repo.mutate("contract-drafts", (rows) => {
    const row = rows.find((row) => row.id === created.id);
    delete row.ruleSetId;
    delete row.ruleSetVersion;
  });
  assert.deepEqual((await contracts.packageTerms(owner, created.id)).ruleSet, {
    id: "R_SERVICE_STD",
    version: "1.0.0",
  });
  const changed = await contracts.update(
    owner,
    (await contracts.create(owner, input())).id,
    { version: 1, title: "Edited title" },
  );
  assert.equal(changed.ruleSetVersion, "2.0.0");
});

test("template backfill is idempotent and preserves explicitly configured releases", async () => {
  await repo.mutate("contract-templates", (rows) => {
    rows[0].ruleSetVersion = "2.0.0";
  });
  await repo.mutate("milestone-templates", (rows) => {
    const service = rows.find((row) => row.contractType === "SERVICES");
    delete service.ruleSetId;
    delete service.ruleSetVersion;
  });
  await templates.seed();
  await templates.seed();
  assert.equal(
    (await repo.list("contract-templates"))[0].ruleSetVersion,
    "2.0.0",
  );
  const service = (await repo.list("milestone-templates")).find(
    (row) => row.contractType === "SERVICES",
  );
  assert.equal(service.ruleSetId, "R_SERVICE_STD");
  assert.equal(service.ruleSetVersion, "1.0.0");
  assert.equal((await repo.list("contract-templates")).length, 4);
});

test("missing legacy supplier names produce a repairable error instead of an organization-code name", async () => {
  const created = await contracts.create(owner, input());
  await agree(created.id);
  await repo.mutate("contract-drafts", (rows) => {
    delete rows.find((row) => row.id === created.id).supplierName;
  });
  await assert.rejects(
    contracts.packageTerms(owner, created.id),
    /PARTY_NAME_UNAVAILABLE/,
  );
});

test("invalid rule configuration is never replaced by a fabricated generic default", async () => {
  const created = await contracts.create(owner, input());
  await agree(created.id);
  await repo.mutate("contract-drafts", (rows) => {
    const row = rows.find((row) => row.id === created.id);
    delete row.ruleSetVersion;
    row.ruleSetId = "R_UNAVAILABLE";
  });
  await assert.rejects(
    contracts.packageTerms(owner, created.id),
    /RULE_SET_UNAVAILABLE/,
  );
  assert.equal(
    configuredRuleSet({ ruleSetId: "R_SERVICE_STD", ruleSetVersion: " " }),
    undefined,
  );
});

test("legacy inference does not reuse a frozen rule for a different contract type", async () => {
  const created = await contracts.create(owner, input());
  await contracts.update(owner, created.id, {
    version: 1,
    type: "MAINTENANCE",
  });
  await agree(created.id);
  await repo.mutate("contract-drafts", (rows) => {
    const row = rows.find((row) => row.id === created.id);
    delete row.ruleSetId;
    delete row.ruleSetVersion;
  });
  assert.deepEqual((await contracts.packageTerms(owner, created.id)).ruleSet, {
    id: "R_MAINTENANCE_STD",
    version: "1.0.0",
  });
});
