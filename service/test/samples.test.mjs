// The draft sample PDF (TV2): POST /contracts/samples.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signActorToken } from "../../packages/nest-common/dist/index.js";
import { startService, stopService } from "./helpers/service.mjs";

const dataDir = mkdtempSync(join(tmpdir(), "contract-samples-"));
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

// The text is drawn in embedded font subsets (glyph ids, compressed streams), so the milestone
// names cannot be searched in the bytes; this checks the PDF and its pages only.
test("renders an unfinished draft of a type as a PDF of three pages or more", async () => {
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

// The milestones are taken as given (no type to cut them from); see above for why their names
// are not looked up in the PDF.
test("renders a PDF from the milestones it is given, with no type at all", async () => {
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
