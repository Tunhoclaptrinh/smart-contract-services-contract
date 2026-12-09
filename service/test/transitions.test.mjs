// The contract state machine (contracts/transitions.ts, BR-A02).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS,
  STATES,
  TRANSITIONS,
  actionsFrom,
  canTransition,
} from "../dist/contracts/transitions.js";

// PHAN_TICH_THIET_KE.md §5.1, written out by hand so a change of the table is noticed; the
// direct path to signing (SEND_TO_SIGN, REOPEN) (agreed 2026-12-04, SERVICE.md).
const ALLOWED = new Set([
  "DRAFT SEND_TO_SIGN",
  "CHANGES_REQUESTED SEND_TO_SIGN",
  "AGREED REOPEN",
  "DRAFT SUBMIT_REVIEW",
  "CHANGES_REQUESTED SUBMIT_REVIEW",
  "IN_REVIEW REQUEST_CHANGES",
  "IN_REVIEW CONFIRM",
  "DRAFT CANCEL",
  "IN_REVIEW CANCEL",
  "CHANGES_REQUESTED CANCEL",
  "AGREED CANCEL",
  "AGREED LOCK",
  "SIGNING UNLOCK",
  "SIGNING ACTIVATE",
]);

test("every (state, action) pair is allowed exactly as in the design table", () => {
  for (const state of STATES)
    for (const action of ACTIONS)
      assert.equal(
        canTransition(state, action),
        ALLOWED.has(`${state} ${action}`),
        `${state} ${action}`,
      );
});

test("ACTIVE and CANCELLED are final", () => {
  assert.deepEqual(actionsFrom("ACTIVE"), []);
  assert.deepEqual(actionsFrom("CANCELLED"), []);
});

test("unknown states and actions are never allowed", () => {
  assert.equal(canTransition("ARCHIVED", "CANCEL"), false);
  assert.equal(canTransition("DRAFT", "DELETE"), false);
});

test("the actions open from a state, and who takes them", () => {
  assert.deepEqual(actionsFrom("IN_REVIEW"), [
    "REQUEST_CHANGES",
    "CONFIRM",
    "CANCEL",
  ]);
  assert.equal(TRANSITIONS.REQUEST_CHANGES.by, "SUPPLIER");
  assert.equal(TRANSITIONS.LOCK.by, "SIGNING");
});

// PHAN_TICH_THIET_KE.md §5.1, written out by hand: where each action leads and who takes it.
// CONFIRM reaches AGREED once both parties confirmed (BR-A08).
const MOVES = {
  SEND_TO_SIGN: { to: "AGREED", by: "BUYER" },
  REOPEN: { to: "DRAFT", by: "BUYER" },
  SUBMIT_REVIEW: { to: "IN_REVIEW", by: "BUYER" },
  REQUEST_CHANGES: { to: "CHANGES_REQUESTED", by: "SUPPLIER" },
  CONFIRM: { to: "AGREED", by: "MEMBER" },
  CANCEL: { to: "CANCELLED", by: "BUYER" },
  LOCK: { to: "SIGNING", by: "SIGNING" },
  UNLOCK: { to: "AGREED", by: "SIGNING" },
  ACTIVATE: { to: "ACTIVE", by: "SIGNING" },
};

test("each action reaches the state and is taken by the actor of the design table", () => {
  assert.deepEqual(Object.keys(TRANSITIONS).sort(), [...ACTIONS].sort());
  for (const action of ACTIONS) {
    const { to, by } = TRANSITIONS[action];
    assert.deepEqual({ to, by }, MOVES[action], action);
  }
});
