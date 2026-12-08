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
