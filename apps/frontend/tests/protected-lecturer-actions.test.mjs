import assert from "node:assert/strict";
import { test } from "node:test";
import { loadActionModule } from "./helpers/loadModule.mjs";

const actions = await loadActionModule(
  "../src/app/(pages)/(lecturer)/dashboard-lecturer/action.tsx"
);

test("lecturer course lookup sends the authenticated session cookie", async (t) => {
  const previousApi = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api/";
  t.after(() => {
    if (previousApi === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previousApi;
  });
  let options;
  t.mock.method(globalThis, "fetch", async (_input, init) => {
    options = init;
    return Response.json({ status: true, data: [] });
  });

  await actions.getCoursesByLecturer("semester", "lecturer");
  assert.equal(options.credentials, "include");
});
