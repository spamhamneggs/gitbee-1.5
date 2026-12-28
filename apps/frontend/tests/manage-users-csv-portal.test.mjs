import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import ts from "typescript";
import { loadActionModule } from "./helpers/loadModule.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const importCsv = await read("../src/app/components/manage-users/ImportCsv.tsx");
const shared = await read("../src/app/components/csv-import/CsvImporter.tsx");
const actions = await read("../src/app/(pages)/(admin)/manage-users/actions.tsx");
const page = await read("../src/app/(pages)/(admin)/manage-users/page.tsx");
const confirmDialog = await read("../src/app/components/manage-users/PopUpConfirmation.tsx");
const scopedRemoval = await read("../src/app/components/csv-import/ScopedRemovalDialog.tsx");

// The selection rules live in a plain module so the picker/drop behaviour can
// be driven directly, without a DOM.
const selectionSource = await read(
  "../src/app/components/csv-import/csvSelection.ts"
);
const { outputText } = ts.transpileModule(selectionSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
});
const { isCsvFile, pickCsvFile, dropCsvFiles } = await import(
  "data:text/javascript;base64," + Buffer.from(outputText).toString("base64")
);

const file = (name, type = "") => ({ name, type });

test("the staff CSV portal links drag & drop to the tested CSV importer", () => {
  assert.match(shared, /onDrop=\{handleDrop\}/, "drop handler is wired");
  assert.match(shared, /onDragOver=/, "drop zone accepts drag");
  assert.match(shared, /onDragEnter=/, "drop zone highlights on drag");
  assert.match(importCsv, /uploadUsersCsv/, "reuses the CSV upload action");
  assert.match(shared, /accept="\.csv,text\/csv"/, "file picker still restricts to CSV");
});

test("the dialog's close button doesn't cover the Template link", () => {
  assert.match(shared, /className="[^"]*\bpr-8\b[^"]*">\s*<h2[^>]*>\{title\}<\/h2>\s*<Link\s+href=\{current\.template\}/);
});

test("files dropped onto the portal are validated before upload", () => {
  assert.match(shared, /dropCsvFiles/, "the drop route validates the dropped file");
  assert.match(selectionSource, /isCsvFile/, "checks the file is a CSV");
  assert.match(selectionSource, /Please choose a CSV file/, "shows a reason for a rejected file");
});

test("the page no longer posts to the legacy Excel endpoint (AR-11)", () => {
  assert.doesNotMatch(actions, /upload-user-excel/, "action no longer calls the Excel endpoint");
  assert.doesNotMatch(actions, /uploadExcelUsers/, "Excel upload action is gone");
  assert.doesNotMatch(page, /ImportExcel/, "the Excel importer is no longer rendered");
  assert.doesNotMatch(page, /Import Excel Lecturer/, "the Excel import button is removed");
});

test("the portal sends the last pick or drop, not an earlier one", () => {
  const first = file("a.csv");
  const second = file("b.csv");

  // Pick a.csv, drop b.csv, then pick a.csv again.
  let outcome = pickCsvFile(first);
  assert.equal(outcome.kind, "selected", "picker selects the first file");
  assert.equal(outcome.file, first);

  outcome = dropCsvFiles(outcome.file, [second]);
  assert.equal(outcome.kind, "selected", "drop replaces the picker's file");
  assert.equal(outcome.file, second);

  outcome = pickCsvFile(first);
  assert.equal(outcome.kind, "selected", "re-picking the first file sends it again");
  assert.equal(outcome.file, first);
});

test("a multi-file drop is rejected and keeps the current selection", () => {
  const current = file("a.csv");
  const outcome = dropCsvFiles(current, [file("b.csv"), file("c.csv")]);

  assert.equal(outcome.kind, "rejected", "a multi-file drop is not a selection");
  assert.equal(outcome.file, current, "the current selection is preserved");
  assert.match(outcome.error, /single CSV file/, "says why the drop was rejected");
});

test("a drop with no files changes nothing", () => {
  const outcome = dropCsvFiles(file("a.csv"), []);

  assert.equal(
    outcome.kind,
    "ignored",
    "a text-only drop is not a selection change, so the report survives"
  );
});

test("only a .csv filename is accepted; the MIME type alone is not enough", () => {
  assert.equal(isCsvFile(file("staff.csv")), true);
  assert.equal(
    isCsvFile(file("staff.txt", "text/csv")),
    false,
    "a CSV MIME type does not excuse a rejected extension"
  );
  assert.equal(pickCsvFile(file("staff.txt", "text/csv")).kind, "rejected");
  assert.equal(
    isCsvFile(file(".csv")),
    false,
    "a bare extension has no filename stem, so the API would reject it"
  );
  assert.equal(pickCsvFile(file(".csv")).kind, "rejected");
});

test("a .csv suffix is accepted even when the stem holds a line separator", () => {
  assert.equal(
    isCsvFile(file("report\u2028.csv")),
    true,
    "a Unicode line separator in the stem must not be mistaken for a rejected suffix"
  );
  assert.equal(isCsvFile(file("Staff.CSV")), true, "the suffix match is case-insensitive");
  assert.equal(isCsvFile(file(".CSV")), false, "a bare extension stays invalid in any case");
});

test("a rejected selection keeps the import report", () => {
  const current = file("a.csv");

  // After a successful import, dropping two files is rejected: the outcome is
  // "rejected", which the portal renders without touching the report.
  const multi = dropCsvFiles(current, [file("b.csv"), file("c.csv")]);
  assert.equal(multi.kind, "rejected", "a multi-file drop is rejected");
  assert.equal(multi.file, current, "the selection is unchanged");
  assert.match(multi.error, /single CSV file/, "the drop error is shown");

  // A single wrong-type file clears the selection, but the outcome is still
  // "rejected", so the report survives there too.
  const invalid = pickCsvFile(file("staff.xlsx"));
  assert.equal(invalid.kind, "rejected", "a wrong-type file is rejected, not selected");
  assert.equal(invalid.file, null, "the rejected file is not selected");
  assert.ok(invalid.error, "the validation error is shown");

  // Choosing a different valid file is "selected", so the report resets.
  const replaced = pickCsvFile(file("b.csv"));
  assert.equal(replaced.kind, "selected", "a new valid file is a selection");
  assert.equal(replaced.file?.name, "b.csv");
});

test("the portal resets the report only for a selected file", () => {
  const apply = shared.slice(shared.indexOf("const applySelection"));
  assert.match(
    apply,
    /if \(outcome\.kind === "selected"\) resetReport\(\)/,
    "only a newly selected file makes the report stale"
  );
  assert.match(
    apply,
    /if \(outcome\.kind === "ignored"\) return;/,
    "an ignored outcome leaves the selection, error and report untouched"
  );
});

test("a failed upload keeps the last import report", () => {
  const upload = shared.slice(shared.indexOf("const handleUpload"));
  assert.match(
    upload,
    /if \(result\.success\) \{[\s\S]*?setReport\(result\.data\)[\s\S]*?\} else \{[\s\S]*?setError\(result\.message\)/,
    "only a successful import replaces the report; a failure shows the reason"
  );
  assert.doesNotMatch(
    upload,
    /else \{[\s\S]*?setReport\(null\)/,
    "a failure must not clear the previous report"
  );
});

test("the portal routes the picker and drops through the tested selector", () => {
  assert.match(
    shared,
    /dropCsvFiles\(selectedFile, event\.dataTransfer\.files\)/,
    "the drop handler routes its files through the tested selector"
  );
  assert.match(
    shared,
    /pickCsvFile\(input\.files/,
    "the picker routes its file through the tested selector"
  );
  assert.match(shared, /input\.value = ""/, "the native input is cleared after reading it");
  assert.match(
    shared,
    /uploadFn\(selectedFile, type\)/,
    "Import sends the React-state selection"
  );
});

test("switching the account type drops the selected file", () => {
  // The Staff and Students schemas require different columns, so a file picked
  // for one type can never be valid for the other. Switching tabs must clear
  // the selection and the native picker, otherwise the stale file gets posted
  // to the wrong endpoint and fails with "Missing required CSV columns".
  // Clicking the already-active tab must be a no-op so the chosen file stays.
  const tabSwitch = shared.slice(shared.indexOf("setType(option)"));
  assert.match(
    shared,
    /if \(option === type\) return;/,
    "the active tab click is a no-op and keeps the chosen file"
  );
  assert.match(
    tabSwitch,
    /setSelectedFile\(null\)/,
    "the selection is cleared when the type changes"
  );
  assert.match(
    tabSwitch,
    /fileInputRef\.current\.value = ""/,
    "the native picker is cleared so it can't re-emit the old file"
  );
});

test("portal messages are announced to assistive tech", () => {
  assert.match(shared, /role="alert"/, "the validation error is exposed as an alert");
});

test("user removal is scoped to an import batch with DELETE + count/snapshot confirmation and role protection (AR-10)", async (t) => {
  const { deleteImportedUsers, getUserImportBatches } = await loadActionModule(
    "../src/app/(pages)/(admin)/manage-users/actions.tsx"
  );
  const previous = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api";
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previous;
  });
  t.mock.method(console, "warn", () => {});

  const requests = [];
  let response = Response.json(
    { status: false, message: "failed", errors: "Unauthorized", data: null },
    { status: 401 }
  );
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, init });
    if (response instanceof Error) throw response;
    return response;
  });

  assert.deepEqual(await deleteImportedUsers({ import_batch_id: "batch-1" }), {
    success: false,
    message: "Unauthorized",
    status: 401,
  });
  assert.equal(requests[0].url, "http://localhost:5001/api/user/admin/users");
  assert.equal(requests[0].init.method, "DELETE");
  assert.equal(requests[0].init.credentials, "include");

  response = Response.json({
    status: true,
    message: "success",
    data: { importBatchIds: ["batch-1", "batch-2"] },
    errors: null,
  });
  const batchesRes = await getUserImportBatches();
  assert.equal(batchesRes.success, true);
  assert.equal(requests[1].url, "http://localhost:5001/api/user/admin/user-import-batches");

  response = new TypeError("fetch failed");
  assert.deepEqual(await deleteImportedUsers({ import_batch_id: "batch-1" }), {
    success: false,
    message: "Couldn't reach the server. Please try again.",
    status: 0,
  });

  const deleteAction = actions.slice(actions.indexOf("export const deleteImportedUsers"));
  assert.doesNotMatch(actions, /remove-user-excel/, "legacy bulk delete endpoint is gone");
  assert.doesNotMatch(page, /Delete All Lecturer/, "the unscoped Delete All Lecturer button is gone");
  assert.match(page, /getUserImportBatches/, "Manage Users loads batch suggestions from the server");
  assert.match(deleteAction, /apiFetch\(/, "uses shared apiFetch");
  assert.match(deleteAction, /user\/admin\/users/, "uses the scoped DELETE /user/admin/users route");
  assert.match(deleteAction, /method:\s*"DELETE"/, "uses HTTP DELETE");
  assert.match(confirmDialog, /deleteImportedUsers/, "the confirmation dialog calls deleteImportedUsers");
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
  assert.match(confirmDialog, /expectedCount/, "the confirmation dialog sends expectedCount");
  assert.match(confirmDialog, /expectedSnapshotToken/, "forwards snapshotToken to catch ABA swaps");
  assert.match(confirmDialog, /roleCounts/, "surfaces per-role breakdown in preview");
  assert.match(confirmDialog, /excludedPrivilegedCounts/, "surfaces excluded privileged accounts");
  assert.match(scopedRemoval, /onDeleted\(result\.deletedCount\)/, "only refreshes after confirmed deletion");
  assert.match(scopedRemoval, /setError\(result\.message\)/, "surfaces deletion errors in the dialog");
  assert.match(shared, /rowError\.line > 0 \? `Line \$\{rowError\.line\}: ` : "Summary: "/, "does not render line 0 as Line 0:");
});

test("CSV backup export neutralizes spreadsheet formula injection", async () => {
  const csvExportSource = await read("../src/app/components/csv-import/csvExport.ts");
  const { outputText: exportJs } = ts.transpileModule(csvExportSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext },
  });
  const { escapeCsvCell } = await import(
    "data:text/javascript;base64," + Buffer.from(exportJs).toString("base64")
  );

  assert.equal(escapeCsvCell('=HYPERLINK("https://evil.example","click")'), `"'=HYPERLINK(""https://evil.example"",""click"")"`);
  assert.equal(escapeCsvCell("+1+1"), "'+1+1");
  assert.equal(escapeCsvCell("-2+3"), "'-2+3");
  assert.equal(escapeCsvCell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell("\t=1"), "'\t=1");
  assert.equal(escapeCsvCell("\r=1"), `"\'\r=1"`);
  assert.equal(escapeCsvCell("José"), "José");
  assert.equal(escapeCsvCell("Ada, Lovelace"), '"Ada, Lovelace"');
});
