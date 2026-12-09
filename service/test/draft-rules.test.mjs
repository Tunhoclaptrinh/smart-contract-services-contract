// The pure rules a draft is checked against on every write (contracts/draft-rules.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  money,
  optionalMoney,
  renumberDuties,
  sameTerms,
  signerProblems,
  supplierChanges,
  switchedTemplate,
  withoutStaleDuties,
} from "../dist/contracts/draft-rules.js";
import { CODES } from "../dist/contracts/errors.js";

const buyer = (userId) => ({ party: "BUYER", userId });
const supplier = (userId) => ({ party: "SUPPLIER", userId });

test("signers: none yet is fine; at most four, both sides, each person once", () => {
  assert.deepEqual(signerProblems(undefined), {});
  assert.deepEqual(signerProblems([buyer("a"), supplier("b")]), {});
  assert.deepEqual(signerProblems([buyer("a")]), {});
  assert.deepEqual(
    signerProblems([
      buyer("a"),
      supplier("b"),
      buyer("c"),
      supplier("d"),
      buyer("e"),
    ]),
    { signers: CODES.SIGNER_COUNT },
  );
  assert.deepEqual(signerProblems([buyer("a"), supplier("a")]), {
    signers: CODES.INVALID_SIGNER,
  });
  assert.deepEqual(signerProblems([buyer("a"), buyer(" ")]), {
    signers: CODES.INVALID_SIGNER,
  });
  assert.deepEqual(signerProblems([buyer("a"), buyer("b")]), {
    signers: CODES.SIGNERS_BOTH_SIDES,
  });
});

test("duties follow renumbered milestones; those of a removed milestone are dropped", () => {
  const members = [
    {
      userId: "u1",
      party: "BUYER",
      duties: [
        { sequence: 1, duty: "EXECUTOR" },
        { sequence: 3, duty: "APPROVER" },
      ],
    },
  ];
  assert.deepEqual(renumberDuties(members, new Map([[3, 2]]))[0].duties, [
    { sequence: 2, duty: "APPROVER" },
  ]);
  assert.deepEqual(withoutStaleDuties(members, [1])[0].duties, [
    { sequence: 1, duty: "EXECUTOR" },
  ]);
});

test("picking a supplier company drops the pending one, and the other way round", () => {
  assert.deepEqual(supplierChanges({}, { supplierId: "S015" }), {
    pendingSupplier: null,
  });
  assert.deepEqual(
    supplierChanges(
      {},
      { pendingSupplier: { name: " Minh Thư ", taxCode: " 0315556677 " } },
    ),
    {
      supplierId: null,
      pendingSupplier: { name: "Minh Thư", taxCode: "0315556677" },
    },
  );
  assert.deepEqual(supplierChanges({}, {}), {});
});

test("percents are stored with a dot and two decimals", () => {
  assert.equal(money("8"), "8.00");
  assert.equal(money("0,05"), "0.05");
  assert.equal(optionalMoney(""), null);
  assert.equal(optionalMoney(null), null);
  assert.equal(optionalMoney("10.5"), "10.50");
});

test("a deviation decision holds only for the terms exactly as they were reviewed", () => {
  const warning = (field, actual) => ({
    field,
    actual,
    verdict: "UNACCEPTABLE",
  });
  const review = { terms: [{ field: "penaltyRatePct", actual: "0.02" }] };
  assert.equal(sameTerms(review, [warning("penaltyRatePct", "0.02")]), true);
  assert.equal(sameTerms(review, [warning("penaltyRatePct", "0.03")]), false);
  assert.equal(sameTerms(review, []), false);
});

test("a new template brings its copy and text, and clears signers when the order changed", () => {
  const row = {
    documentBody: "Văn bản mẫu cũ",
    templateSnapshot: {
      documentBody: "Văn bản mẫu cũ",
      signerRoles: "CONTRACT_OWNER;SUPPLIER",
    },
  };
  const template = {
    id: "TPL_NEW",
    version: 2,
    name: "Mẫu mới",
    documentBody: "Văn bản mẫu mới",
    signerRoles: "SUPPLIER;CONTRACT_OWNER",
  };
  const fields = switchedTemplate(
    row,
    template,
    { type: "SERVICES" },
    { id: "R", version: "1.0.0" },
    {},
  );
  assert.equal(fields.templateId, "TPL_NEW");
  assert.equal(fields.documentBody, "Văn bản mẫu mới");
  assert.deepEqual(fields.signers, []);
  // Text the drafter wrote is kept; the same signing order keeps the signers.
  const own = switchedTemplate(
    { ...row, documentBody: "Văn bản tự soạn" },
    { ...template, signerRoles: "CONTRACT_OWNER;SUPPLIER" },
    { type: "SERVICES" },
    { id: "R", version: "1.0.0" },
    {},
  );
  assert.equal(own.documentBody, undefined);
  assert.equal(own.signers, undefined);
});
