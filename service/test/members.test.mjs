// Members and duties (contracts/members.ts): the list itself, BR-A06, BR-A07.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EVENT_SIDE,
  executorProblems,
  memberProblems,
  sodProblems,
} from "../dist/contracts/members.js";

const sequences = [1, 2, 3];
const member = (userId, party, duties = [], extra = {}) => ({
  userId,
  party,
  duties: duties.map(([sequence, duty]) => ({ sequence, duty })),
  ...extra,
});

test("every document type belongs to exactly one party", () => {
  assert.equal(EVENT_SIDE.ACCEPTANCE, "BUYER");
  assert.equal(EVENT_SIDE.DELIVERY, "SUPPLIER");
  assert.ok(
    Object.values(EVENT_SIDE).every((side) =>
      ["BUYER", "SUPPLIER"].includes(side),
    ),
  );
});

test("a valid member list has no problems", () => {
  assert.deepEqual(
    memberProblems(
      [
        member("u-owner", "BUYER", [[1, "APPROVER"]]),
        member("u-sup", "SUPPLIER", [[1, "EXECUTOR"]]),
      ],
      sequences,
      "u-owner",
    ),
    {},
  );
});

test("a person listed twice, or with an empty id, is refused", () => {
  assert.deepEqual(
    memberProblems(
      [
        member("u-owner", "BUYER"),
        member("u-owner", "SUPPLIER"),
        member(" ", "BUYER"),
      ],
      sequences,
      "u-owner",
    ),
    {
      "members.1.userId": "INVALID_MEMBER",
      "members.2.userId": "INVALID_MEMBER",
    },
  );
});

test("a duty on an unknown milestone, or given twice, is refused", () => {
  assert.deepEqual(
    memberProblems(
      [
        member("u-owner", "BUYER", [[9, "EXECUTOR"]]),
        member("u-b", "BUYER", [
          [1, "APPROVER"],
          [1, "APPROVER"],
        ]),
      ],
      sequences,
      "u-owner",
    ),
    {
      "members.0.duties": "INVALID_MEMBER",
      "members.1.duties": "INVALID_MEMBER",
    },
  );
});

test("the editor cannot remove themselves", () => {
  assert.deepEqual(
    memberProblems([member("u-b", "BUYER")], sequences, "u-owner"),
    { members: "INVALID_MEMBER" },
  );
});

test("a member's role belongs to their party", () => {
  assert.deepEqual(
    memberProblems(
      [
        member("u-owner", "BUYER", [], { role: "CONTRACT_OWNER" }),
        member("u-fin", "BUYER", [], { role: "FINANCE_APPROVER" }),
        member("u-s", "SUPPLIER", [], { role: "CONTRACT_OWNER" }),
        member("u-b", "BUYER", [], { role: "SUPPLIER" }),
        member("u-org", "BUYER", [], { role: "ORG_ADMIN" }),
      ],
      sequences,
      "u-owner",
    ),
    {
      "members.2.role": "ROLE_WRONG_SIDE",
      "members.3.role": "ROLE_WRONG_SIDE",
    },
  );
});

const milestones = sequences.map((sequence) => ({ sequence }));

test("BR-A06: every milestone has someone carrying it out", () => {
  const problems = executorProblems(
    [
      member("u-owner", "BUYER", [[1, "EXECUTOR"]]),
      member("u-sup", "SUPPLIER", [
        [2, "EXECUTOR"],
        [3, "APPROVER"],
      ]),
    ],
    milestones,
  );
  // Milestone 3 only has an approver.
  assert.deepEqual(problems, { "milestones.2": "EXECUTOR_MISSING" });
});

test("BR-A06: each party with documents on a milestone has someone carrying it out", () => {
  const goods = [
    { sequence: 1, eventTypes: ["CONTRACT_SIGNED"] },
    { sequence: 2, eventTypes: ["DELIVERY", "INVOICE"] },
    { sequence: 3, eventTypes: [] },
    { sequence: 4, eventTypes: ["UAT_PASSED", "INVOICE"] },
  ];
  // The buyer alone on the delivery: nobody may submit its delivery note.
  assert.deepEqual(
    executorProblems(
      [
        member("u-owner", "BUYER", [
          [1, "EXECUTOR"],
          [2, "EXECUTOR"],
          [3, "EXECUTOR"],
          [4, "EXECUTOR"],
        ]),
      ],
      goods,
    ),
    // MS4 needs the supplier too, for its invoice.
    {
      "milestones.1": "EXECUTOR_WRONG_SIDE",
      "milestones.3": "EXECUTOR_WRONG_SIDE",
    },
  );
  // The supplier carries it out, the buyer alongside as well (the E2E team): fine; the milestone
  // without documents goes to either party.
  assert.deepEqual(
    executorProblems(
      [
        member("u-owner", "BUYER", [
          [1, "EXECUTOR"],
          [2, "EXECUTOR"],
          [4, "EXECUTOR"],
        ]),
        member("u-supplier", "SUPPLIER", [
          [2, "EXECUTOR"],
          [3, "EXECUTOR"],
          [4, "EXECUTOR"],
        ]),
      ],
      goods,
    ),
    {},
  );
});

test("BR-A06: a member only submits documents of their own party", () => {
  const all = [
    [1, "EXECUTOR"],
    [2, "EXECUTOR"],
    [3, "EXECUTOR"],
  ];
  assert.deepEqual(
    executorProblems(
      [
        member("u-owner", "BUYER", all, { eventTypes: ["ACCEPTANCE"] }),
        member("u-sup", "SUPPLIER", [], {
          eventTypes: ["DELIVERY", "UAT_PASSED"],
        }),
      ],
      milestones,
    ),
    { "members.1.eventTypes": "EVENT_WRONG_SIDE" },
  );
});

test("BR-A07: nobody approves a milestone they carry out", () => {
  assert.deepEqual(
    sodProblems([
      member("u-owner", "BUYER", [
        [1, "EXECUTOR"],
        [2, "APPROVER"],
      ]),
      member("u-legal", "BUYER", [
        [3, "EXECUTOR"],
        [3, "APPROVER"],
      ]),
    ]),
    { "members.1.duties": "SOD_CONFLICT" },
  );
});
