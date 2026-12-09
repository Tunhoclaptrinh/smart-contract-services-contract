// Events of a transition (contracts/events.ts): which step publishes what, in the v1 envelope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isEventEnvelope } from "../../packages/nest-common/dist/index.js";
import { transitionEvents } from "../dist/contracts/events.js";

const owner = {
  id: "u-owner",
  role: "CONTRACT_OWNER",
  organizationId: "B010",
};
const row = (state) => ({
  id: "B010-2026-0001",
  version: 2,
  state,
  organizationId: "B010",
  supplierId: "S015",
  members: [
    { userId: "u-owner", party: "BUYER" },
    { userId: "u-buyer", party: "BUYER" },
    { userId: "u-supplier", party: "SUPPLIER" },
    { userId: "u-supplier", party: "SUPPLIER" },
  ],
});

test("SUBMIT_REVIEW asks the supplier to review", () => {
  const [event, ...rest] = transitionEvents(row("IN_REVIEW"), "DRAFT", owner);
  assert.equal(rest.length, 0);
  assert.ok(isEventEnvelope(event));
  assert.equal(event.type, "contract.review_requested");
  assert.equal(event.source, "contract");
  assert.equal(event.organizationId, "B010");
  assert.deepEqual(event.subject, {
    resource: "contract-drafts",
    id: "B010-2026-0001",
  });
  assert.deepEqual(event.data, {
    contractId: "B010-2026-0001",
    partyId: "S015",
    recipientIds: ["u-supplier"],
  });
  assert.equal(event.actor.id, "u-owner");
});

test("a resubmit after changes asks again", () => {
  const events = transitionEvents(row("IN_REVIEW"), "CHANGES_REQUESTED", owner);
  assert.deepEqual(
    events.map((e) => e.type),
    ["contract.review_requested"],
  );
});

test("the last CONFIRM publishes contract.agreed", () => {
  const [event] = transitionEvents(row("AGREED"), "IN_REVIEW", owner);
  assert.equal(event.type, "contract.agreed");
  assert.deepEqual(event.data, {
    contractId: "B010-2026-0001",
    recipientIds: ["u-buyer", "u-supplier"],
  });
});

// SEND_TO_SIGN skips the review round: from DRAFT or CHANGES_REQUESTED straight to AGREED.
test("SEND_TO_SIGN publishes contract.agreed", () => {
  for (const from of ["DRAFT", "CHANGES_REQUESTED"]) {
    const events = transitionEvents(row("AGREED"), from, owner);
    assert.deepEqual(
      events.map((e) => e.type),
      ["contract.agreed"],
      from,
    );
    assert.ok(isEventEnvelope(events[0]));
    assert.deepEqual(events[0].data, {
      contractId: "B010-2026-0001",
      recipientIds: ["u-buyer", "u-supplier"],
    });
  }
});

// REOPEN takes an agreed contract back to a draft before any session: no news for anyone.
test("REOPEN publishes nothing", () => {
  assert.deepEqual(transitionEvents(row("DRAFT"), "AGREED", owner), []);
});

test("other steps publish nothing", () => {
  const silent = [
    ["IN_REVIEW", "IN_REVIEW"], // the first CONFIRM
    ["AGREED", "SIGNING"], // UNLOCK, a compensation: signing already knows
    ["CHANGES_REQUESTED", "IN_REVIEW"],
    ["CANCELLED", "DRAFT"],
    ["SIGNING", "AGREED"],
    ["ACTIVE", "SIGNING"], // signing publishes contract.activated itself
  ];
  for (const [to, from] of silent)
    assert.deepEqual(
      transitionEvents(row(to), from, owner),
      [],
      `${from}→${to}`,
    );
});

test("legacy membership is empty and agreement excludes the supplier actor", () => {
  assert.deepEqual(
    transitionEvents(
      { ...row("AGREED"), members: undefined },
      "IN_REVIEW",
      owner,
    )[0].data.recipientIds,
    [],
  );
  assert.deepEqual(
    transitionEvents(row("AGREED"), "IN_REVIEW", {
      ...owner,
      id: "u-supplier",
    })[0].data.recipientIds,
    ["u-owner", "u-buyer"],
  );
});
