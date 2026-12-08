// The draft sample PDF (TV2): POST /contracts/samples, as CodeCash POST /contract-samples.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signActorToken } from "../../packages/nest-common/dist/index.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), "contract-samples-"));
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
const sample = (token, body) => call("POST", "/contracts/samples", token, body);

const pdfOf = async (res) => Buffer.from(await res.arrayBuffer());

test("renders an unfinished draft as a PDF with the milestones of the type's template", async () => {
  const res = await sample(owner, {
    language: "vi",
    title: "Hợp đồng mẫu",
    type: "GOODS_SUPPLY",
    valueVnd: "1000000000",
    startDate: "2026-12-01",
    endDate: "2027-06-30",
    signers: [{ party: "BUYER", name: "Nguyễn Văn A" }],
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^application\/pdf/);
  const pdf = await pdfOf(res);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  // Title page, articles and the signature page: more than one page.
  const pages = pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? [];
  assert.ok(pages.length >= 3, `pages: ${pages.length}`);
});

test("renders the milestones it is given, with no type at all", async () => {
  const res = await sample(owner, {
    milestones: [
      {
        sequence: 1,
        type: "SIGNING",
        name: "Ký",
        paymentPercent: "100.00",
        plannedVnd: "5000000",
        dueDate: "2026-12-10",
        eventTypes: ["CONTRACT_SIGNED"],
        latePenalty: false,
        evidenceNote: "Bản gốc có dấu đỏ của hai bên",
      },
    ],
  });
  assert.equal(res.status, 200);
  assert.equal((await pdfOf(res)).subarray(0, 5).toString(), "%PDF-");
});

test("refuses a field of the wrong shape and a caller who cannot draft", async () => {
  const bad = await sample(owner, { valueVnd: "12.5", graceDays: 99 });
  assert.equal(bad.status, 400);
  const admin = await sample(actor("u-admin", "SYSTEM_ADMIN"), {});
  assert.equal(admin.status, 403);
});
