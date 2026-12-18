import assert from "node:assert/strict";
import { test } from "node:test";
import { loadActionModule } from "./helpers/loadModule.mjs";

const { uploadUsersCsv } = await loadActionModule(
  "../src/app/(pages)/(admin)/manage-users/actions.tsx"
);

test("user CSV imports post the file with the admin session to the matching endpoint", async (t) => {
  const previous = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api/";
  const report = { totalParsed: 2, createdCount: 1, skippedCount: 0, failedCount: 1, errors: [{ line: 3, errors: ["email: must be a valid email address"] }] };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    return Response.json({ status: true, data: report });
  });
  try {
    const file = new File(["lecturer_code,name\n"], "staff.csv", { type: "text/csv" });
    for (const type of ["staff", "student"]) {
      const result = await uploadUsersCsv(file, type);
      assert.deepEqual(result, { success: true, data: report, status: 200 });
      assert.equal(calls.at(-1).url, `http://localhost:5001/api/user/admin/upload-${type}-csv`);
      assert.equal(calls.at(-1).method, "POST");
      assert.equal(calls.at(-1).credentials, "include");
      assert.equal(calls.at(-1).body.get("file").name, "staff.csv");
    }
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previous;
  }
});

test("user CSV imports surface the backend's reason, or a reachability error", async (t) => {
  const previous = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api/";
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previous;
  });
  t.mock.method(console, "warn", () => {});
  let response = Response.json({ status: false, errors: "Only CSV files are allowed." }, { status: 400 });
  t.mock.method(globalThis, "fetch", async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  const file = new File(["x"], "staff.xlsx");
  assert.deepEqual(await uploadUsersCsv(file, "staff"), { success: false, message: "Only CSV files are allowed.", status: 400 });

  response = Response.json({ status: false, errors: { unexpected: true } }, { status: 400 });
  assert.deepEqual(await uploadUsersCsv(file, "staff"), { success: false, message: "Import failed.", status: 400 });

  response = new TypeError("fetch failed");
  assert.deepEqual(await uploadUsersCsv(file, "staff"), { success: false, message: "Couldn't reach the server. Please try again.", status: 0 });
});
