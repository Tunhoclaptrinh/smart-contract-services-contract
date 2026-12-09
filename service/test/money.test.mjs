// Money of contracts (contracts/money.ts): whole VND strings, shares that always total the value.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  splitVnd,
  upgradeContractMoney,
  upgradeTemplateMoney,
} from "../dist/contracts/money.js";

test("BR-A03: shares round down and the last takes the remainder", () => {
  const shares = splitVnd("1234567890", ["20.00", "40.00", "30.00", "10.00"]);
  assert.deepEqual(shares, [
    "246913578",
    "493827156",
    "370370367",
    "123456789",
  ]);
  assert.equal(
    shares.reduce((sum, share) => sum + BigInt(share), 0n),
    1234567890n,
  );
});

test("an odd value split in three never loses a dong", () => {
  const shares = splitVnd("100", ["33.33", "33.33", "33.34"]);
  assert.deepEqual(shares, ["33", "33", "34"]);
});

// 66.67% of 100 is 66.67: rounding to nearest would give 67, rounding down gives 66.
test("BR-A03: a share rounds down, never to the nearest dong", () => {
  assert.deepEqual(splitVnd("100", ["66.67", "33.33"]), ["66", "34"]);
  // 50.5 rounds down to 50; the last share takes the odd dong.
  assert.deepEqual(splitVnd("101", ["50.00", "50.00"]), ["50", "51"]);
});

test("a draft stored in million VND moves to whole VND once", () => {
  const row = {
    id: "B010-2026-0001",
    valueMillion: "1234.57",
    milestones: [
      { sequence: 1, valueMillion: "493.83" },
      { sequence: 2, valueMillion: "740.74" },
    ],
  };
  assert.equal(upgradeContractMoney(row), true);
  assert.equal(row.valueVnd, "1234570000");
  assert.equal(row.valueMillion, undefined);
  assert.deepEqual(
    row.milestones.map((m) => [m.plannedVnd, m.valueMillion]),
    [
      ["493830000", undefined],
      ["740740000", undefined],
    ],
  );
  assert.equal(upgradeContractMoney(row), false);
});

test("a template stored in million VND moves to whole VND", () => {
  const row = { id: "BUYER_FIRST", valueMillion: "1000.00" };
  assert.equal(upgradeTemplateMoney(row), true);
  assert.equal(row.valueVnd, "1000000000");
  assert.equal(upgradeTemplateMoney({ id: "X", valueVnd: "5" }), false);
});

test("a bad stored amount is left as it is instead of stopping the service", () => {
  const row = { id: "X", valueMillion: null, milestones: [] };
  assert.equal(upgradeContractMoney(row), false);
  assert.equal(row.valueMillion, null);
  assert.equal(row.valueVnd, undefined);
});

test("a row already in VND loses the stale million value", () => {
  const row = { id: "X", valueVnd: "2000000000", valueMillion: "1000.00" };
  assert.equal(upgradeContractMoney(row), true);
  assert.deepEqual(row, { id: "X", valueVnd: "2000000000" });
});
