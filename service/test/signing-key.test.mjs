// The key the signing service sends on internal routes (contracts/signing-key.guard.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SigningKeyGuard } from "../dist/contracts/signing-key.guard.js";

test("signing guard rejects absent or short configuration with 503", () => {
  const previous = process.env.SIGNING_CONTRACT_KEY;
  try {
    for (const configured of [undefined, "short"]) {
      if (configured === undefined) delete process.env.SIGNING_CONTRACT_KEY;
      else process.env.SIGNING_CONTRACT_KEY = configured;
      assert.throws(
        () => new SigningKeyGuard().canActivate({}),
        (error) =>
          error.getStatus() === 503 &&
          error.message === "SIGNING_KEY_NOT_CONFIGURED",
      );
    }
  } finally {
    if (previous === undefined) delete process.env.SIGNING_CONTRACT_KEY;
    else process.env.SIGNING_CONTRACT_KEY = previous;
  }
});

const KEY = "test-signing-contract-key-00000000001";
const context = (headers) => ({
  switchToHttp: () => ({ getRequest: () => ({ headers }) }),
});
/** Runs `check` with SIGNING_CONTRACT_KEY set to KEY, then puts the previous value back. */
const withKey = (check) => {
  const previous = process.env.SIGNING_CONTRACT_KEY;
  process.env.SIGNING_CONTRACT_KEY = KEY;
  try {
    check();
  } finally {
    if (previous === undefined) delete process.env.SIGNING_CONTRACT_KEY;
    else process.env.SIGNING_CONTRACT_KEY = previous;
  }
};

test("signing guard lets the configured key through", () => {
  withKey(() =>
    assert.equal(
      new SigningKeyGuard().canActivate(context({ "x-signing-key": KEY })),
      true,
    ),
  );
});

// A wrong key of the same length, a short one and none at all are all 401.
test("signing guard rejects a wrong or missing key with 401", () => {
  withKey(() => {
    for (const headers of [
      { "x-signing-key": KEY.replace(/1$/, "2") },
      { "x-signing-key": "short" },
      {},
    ])
      assert.throws(
        () => new SigningKeyGuard().canActivate(context(headers)),
        (error) =>
          error.getStatus() === 401 && error.message === "INVALID_SIGNING_KEY",
        JSON.stringify(headers),
      );
  });
});
