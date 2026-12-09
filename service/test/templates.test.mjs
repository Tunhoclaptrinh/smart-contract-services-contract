// GET /templates over HTTP on the built service (TV2 task 4): seed data, sign-in required, seeded once.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signActorToken } from "../../packages/nest-common/dist/index.js";
import { startService, stopService } from "./helpers/service.mjs";

const dataDir = mkdtempSync(join(tmpdir(), "contract-templates-"));
let port;
let base;
let child;

/** Starts the service on the shared throwaway storage (same port on a restart), waits for /health. */
async function start() {
  ({ child, port, base } = await startService({ DATA_DIR: dataDir }, port));
}
async function stop() {
  await stopService(child);
  child = undefined;
}
before(start);
after(async () => {
  await stop();
  rmSync(dataDir, { recursive: true, force: true });
});

const token = signActorToken({
  id: "u-owner",
  email: "owner@example.test",
  displayName: "Owner",
  role: "CONTRACT_OWNER",
  organizationId: "B010",
  roleChipOrganization: "B010",
  partyId: null,
  title: "",
  permissions: [],
});
const getTemplates = () =>
  fetch(`${base}/templates`, {
    headers: { authorization: `Bearer ${token}` },
  });

/** Sum of decimal percents in hundredths, without floats. */
const totalHundredths = (stages) =>
  stages.reduce((sum, s) => sum + Number(s.paymentPercent.replace(".", "")), 0);

test("a signed-in user gets the five contract templates and the eight workflows", async () => {
  const res = await getTemplates();
  assert.equal(res.status, 200);
  const { data } = await res.json();

  assert.deepEqual(data.contractTemplates.map((t) => t.id).sort(), [
    "BUYER_FIRST",
    "CUSTOM",
    "SINGLE_SIGNER",
    "SUPPLIER_FIRST",
    "THREE_PARTY",
  ]);
  const buyerFirst = data.contractTemplates.find((t) => t.id === "BUYER_FIRST");
  assert.equal(buyerFirst.name, "Bên mua ký trước");
  assert.equal(buyerFirst.signerRoles, "CONTRACT_OWNER;SUPPLIER");
  assert.equal(buyerFirst.valueVnd, "1000000000");
  assert.equal(buyerFirst.maxPenaltyPct, "8.00");
  assert.equal(buyerFirst.graceDays, 5);

  // Two workflows per Data Pack type: the Data Pack one, looked up by id, and a shorter choice.
  assert.equal(data.workflows.length, 8);
  const byId = Object.fromEntries(data.workflows.map((w) => [w.id, w]));
  const dataPack = {
    WF_GOODS_4STAGE: ["GOODS_SUPPLY", 4],
    WF_SERVICE_4STAGE: ["SERVICES", 4],
    WF_SOFTWARE_5STAGE: ["SOFTWARE_IMPLEMENTATION", 5],
    WF_MAINTENANCE_3STAGE: ["MAINTENANCE", 3],
  };
  for (const [id, [contractType, stages]] of Object.entries(dataPack)) {
    assert.ok(byId[id], id);
    assert.equal(byId[id].contractType, contractType, id);
    assert.equal(byId[id].stages.length, stages, id);
  }
  for (const type of Object.values(dataPack).map(([type]) => type))
    assert.equal(
      data.workflows.filter((w) => w.contractType === type).length,
      2,
      type,
    );
});

test("every workflow totals 100.00 and its due-date offsets do not decrease", async () => {
  const { data } = await (await getTemplates()).json();
  for (const workflow of data.workflows) {
    assert.equal(totalHundredths(workflow.stages), 10000, workflow.id);
    workflow.stages.forEach((stage, index) => {
      assert.equal(stage.sequence, index + 1, workflow.id);
      if (index)
        assert.ok(
          stage.offsetDays >= workflow.stages[index - 1].offsetDays,
          `${workflow.id} stage ${stage.sequence}`,
        );
    });
  }
});

test("without a token the answer is 401 problem+json with a code", async () => {
  const res = await fetch(`${base}/templates`);
  assert.equal(res.status, 401);
  assert.match(res.headers.get("content-type"), /problem\+json/);
  const body = await res.json();
  assert.equal(typeof body.code, "string");
  assert.ok(body.code.length > 0);
});

test("a restart on the same storage does not seed the templates twice", async () => {
  await stop();
  await start();
  const { data } = await (await getTemplates()).json();
  assert.equal(data.contractTemplates.length, 5);
  // Two milestone templates per Data Pack type: the Data Pack one and a shorter choice.
  assert.equal(data.workflows.length, 8);
});

test("templates and drafts stored in million VND move to whole VND on restart", async () => {
  await stop();
  const file = join(dataDir, "records.json");
  const records = JSON.parse(readFileSync(file, "utf8"));
  const template = records["contract-templates"].find(
    (t) => t.id === "BUYER_FIRST",
  );
  delete template.valueVnd;
  template.valueMillion = "1234.57";
  records["contract-drafts"] = [
    {
      id: "B010-2026-0009",
      valueMillion: "1000.00",
      milestones: [{ sequence: 1, valueMillion: "1000.00" }],
    },
  ];
  writeFileSync(file, JSON.stringify(records));
  await start();

  const { data } = await (await getTemplates()).json();
  const upgraded = data.contractTemplates.find((t) => t.id === "BUYER_FIRST");
  assert.equal(upgraded.valueVnd, "1234570000");
  const stored = JSON.parse(readFileSync(file, "utf8"))["contract-drafts"][0];
  assert.equal(stored.valueVnd, "1000000000");
  assert.equal(stored.valueMillion, undefined);
  assert.equal(stored.milestones[0].plannedVnd, "1000000000");
});
