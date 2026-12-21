import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadActionModule } from "./helpers/loadModule.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const importCsv = await read("../src/app/components/manage-transactions/ImportCsv.tsx");
const confirmDialog = await read("../src/app/components/manage-transactions/PopUpConfirmation.tsx");
const actions = await read("../src/app/(pages)/(admin)/manage-transactions/actions.tsx");
const page = await read("../src/app/(pages)/(admin)/manage-transactions/page.tsx");

test("manage-transactions imports via CSV and drops all legacy Excel references", async (t) => {
  assert.doesNotMatch(actions, /upload-transaction-excel/, "legacy Excel upload route is removed");
  assert.doesNotMatch(actions, /remove-transaction-excel/, "legacy Excel remove route is removed");
  assert.doesNotMatch(page, /ImportExcel/, "legacy Excel component is removed");
  assert.doesNotMatch(page, /Delete All Transactions/, "unscoped delete button is removed");

  assert.match(actions, /apiFetch/, "actions route requests through shared apiFetch");
  assert.match(actions, /upload-transaction-csv/, "posts to the CSV class transaction endpoint");
  assert.match(actions, /user\/admin\/class-transactions/, "calls scoped DELETE class-transactions endpoint");
  assert.match(actions, /method:\s*"DELETE"/, "uses HTTP DELETE for scoped removal");
  assert.match(importCsv, /transactions-template\.csv/, "links the CSV template");
  assert.match(importCsv, /uploadTransactionsCsv/, "wires uploadTransactionsCsv");
  assert.match(page, /ImportCsv/, "renders ImportCsv");
  assert.match(page, /Remove Transactions/, "offers scoped removal trigger");
  assert.match(confirmDialog, /allowSemester=\{true\}/, "scopes removal by semester or batch");
  const previewFn = confirmDialog.slice(
    confirmDialog.indexOf("const handlePreviewCount"),
    confirmDialog.indexOf("const handleDownloadBackup")
  );
  const backupFn = confirmDialog.slice(
    confirmDialog.indexOf("const handleDownloadBackup"),
    confirmDialog.indexOf("const handleConfirmDelete")
  );
  assert.doesNotMatch(previewFn, /includeRows/, "count preview does not transfer backup rows");
  assert.match(backupFn, /includeRows:\s*true/, "backup download fetches full server-scoped rows lazily");
  assert.match(confirmDialog, /expectedCount/, "confirms matching count before deleting");

  // Verify apiFetch URL normalization when NEXT_PUBLIC_BACKEND_API lacks a trailing slash.
  const { deleteClassTransactions } = await loadActionModule(
    "../src/app/(pages)/(admin)/manage-transactions/actions.tsx"
  );
  const previous = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api";
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previous;
  });

  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(String(url));
    return Response.json({
      status: true,
      message: "success",
      data: { confirmed: false, matchingCount: 2 },
      errors: null,
    });
  });

  const res = await deleteClassTransactions({ semester_id: "SEM-1", confirm: false });
  assert.equal(res.success, true);
  assert.deepEqual(urls, ["http://localhost:5001/api/user/admin/class-transactions"]);
});
