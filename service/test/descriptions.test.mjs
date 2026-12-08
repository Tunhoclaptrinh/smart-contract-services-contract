// The seeded descriptions the contract reader matches contracts and instalments against.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CUSTOM_MILESTONE_DESCRIPTION,
  MILESTONE_DESCRIPTIONS,
  PREVIOUS_MILESTONE_DESCRIPTIONS,
  refreshedDescription,
} from "../dist/templates/milestone-descriptions.js";
import {
  PREVIOUS_TYPE_DESCRIPTIONS,
  TYPE_DESCRIPTIONS,
} from "../dist/templates/seed.js";

test("a seed row with no description, or one an earlier seed wrote, gets the current text", () => {
  const [old] = PREVIOUS_TYPE_DESCRIPTIONS.SERVICES;
  const latest = TYPE_DESCRIPTIONS.SERVICES;
  assert.equal(refreshedDescription("", latest, [old]), latest);
  assert.equal(refreshedDescription(undefined, latest, [old]), latest);
  assert.equal(refreshedDescription(old, latest, [old]), latest);
});

test("a description an administrator wrote stays", () => {
  const own = "Hợp đồng thuê kho bãi của công ty, trả theo tháng.";
  assert.equal(
    refreshedDescription(
      own,
      TYPE_DESCRIPTIONS.SERVICES,
      PREVIOUS_TYPE_DESCRIPTIONS.SERVICES,
    ),
    undefined,
  );
  // A code the seed does not describe is left alone.
  assert.equal(refreshedDescription("", undefined, []), undefined);
});

test("every seeded type says where its neighbour takes over", () => {
  for (const [code, text] of Object.entries(TYPE_DESCRIPTIONS)) {
    assert.match(text, /Hợp đồng hay ghi "/, code);
    assert.match(text, /Không dùng/, code);
    assert.ok(!PREVIOUS_TYPE_DESCRIPTIONS[code].includes(text), code);
  }
  for (const [type, text] of Object.entries(MILESTONE_DESCRIPTIONS)) {
    assert.match(text, /Hợp đồng hay ghi "/, type);
    assert.ok(!PREVIOUS_MILESTONE_DESCRIPTIONS[type].includes(text), type);
  }
  assert.ok(
    !PREVIOUS_MILESTONE_DESCRIPTIONS.OTHER.includes(
      CUSTOM_MILESTONE_DESCRIPTION,
    ),
  );
});

test("neighbouring milestones point at each other", () => {
  assert.match(MILESTONE_DESCRIPTIONS.DELIVERY, /Nghiệm thu/);
  assert.match(MILESTONE_DESCRIPTIONS.ACCEPTANCE, /Giao hàng/);
  assert.match(MILESTONE_DESCRIPTIONS.INTERIM_DELIVERY, /Nghiệm thu cuối/);
  assert.match(MILESTONE_DESCRIPTIONS.FINAL_ACCEPTANCE, /Bàn giao giữa kỳ/);
  assert.match(MILESTONE_DESCRIPTIONS.UAT_PASS, /Nghiệm thu vận hành/);
});
