import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const importCsv = await read("../src/app/components/manage-transactions/ImportCsv.tsx");
const confirmDialog = await read("../src/app/components/manage-transactions/PopUpConfirmation.tsx");
const actions = await read("../src/app/(pages)/(admin)/manage-transactions/actions.tsx");
const page = await read("../src/app/(pages)/(admin)/manage-transactions/page.tsx");

test("manage-transactions imports via CSV and drops all legacy Excel references", () => {
  assert.doesNotMatch(actions, /upload-transaction-excel/, "legacy Excel upload route is removed");
  assert.doesNotMatch(actions, /remove-transaction-excel/, "legacy Excel remove route is removed");
  assert.doesNotMatch(page, /ImportExcel/, "legacy Excel component is removed");
  assert.doesNotMatch(page, /Delete All Transactions/, "unscoped delete button is removed");

  assert.match(actions, /upload-transaction-csv/, "posts to the CSV class transaction endpoint");
  assert.match(actions, /user\/admin\/class-transactions/, "calls scoped DELETE class-transactions endpoint");
  assert.match(actions, /method:\s*"DELETE"/, "uses HTTP DELETE for scoped removal");
  assert.match(importCsv, /transactions-template\.csv/, "links the CSV template");
  assert.match(importCsv, /uploadTransactionsCsv/, "wires uploadTransactionsCsv");
  assert.match(page, /ImportCsv/, "renders ImportCsv");
  assert.match(page, /Remove Transactions/, "offers scoped removal trigger");
  assert.match(confirmDialog, /allowSemester=\{true\}/, "scopes removal by semester or batch");
  assert.match(confirmDialog, /includeRows:\s*true/, "fetches full server-scoped rows for the backup CSV");
  assert.match(confirmDialog, /expectedCount/, "confirms matching count before deleting");
});
