import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { loadActionModule } from "./helpers/loadModule.mjs";

const { createGroup, deleteGroup } = await loadActionModule(
  "../src/app/(pages)/(student)/course/actions.tsx"
);

let previousApi;
beforeEach(() => {
  previousApi = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api/";
});
afterEach(() => {
  if (previousApi === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
  else process.env.NEXT_PUBLIC_BACKEND_API = previousApi;
});

const group = { semester_id: "semester", course_id: "ACCT6411020", class_id: "LA59", student_ids: ["2501959296", "2799999999"] };
const answer = (status, body) => async () => Response.json(body, { status });

test("a rejected group carries the backend's reason", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", answer(400, {
    message: "failed", status: false, data: null, errors: "Not enrolled in this class: 2799999999",
  }));
  assert.deepEqual(await createGroup(group), { success: false, message: "Not enrolled in this class: 2799999999", status: 400 });
});

test("validation messages are joined into one line", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", answer(400, {
    message: "failed", status: false, data: null, errors: ["semester_id is required", "class is required"],
  }));
  assert.equal((await createGroup(group)).message, "semester_id is required, class is required");
});

test("an error without a reason falls back to a generic message", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", answer(500, { message: "failed", status: false, data: null }));
  assert.equal((await createGroup(group)).message, "Failed to create group");
});

test("a created group is returned as success", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", answer(200, { message: "successful", status: true, data: [{ id: 1 }] }));
  assert.deepEqual(await createGroup(group), { success: true, data: [{ id: 1 }], status: 200 });
});

test("group creation sends the authenticated session cookie", async (t) => {
  t.mock.method(console, "log", () => {});
  let options;
  t.mock.method(globalThis, "fetch", async (_input, init) => {
    options = init;
    return Response.json({ message: "successful", status: true, data: [] });
  });
  await createGroup(group);
  assert.equal(options.credentials, "include");
});

test("student group deletion sends the authenticated session cookie and numeric group", async (t) => {
  let options;
  t.mock.method(globalThis, "fetch", async (_input, init) => {
    options = init;
    return Response.json({ message: "successful", status: true, data: { count: 1 } });
  });
  await deleteGroup("semester", "course", "class", "4");
  assert.equal(options.credentials, "include");
  assert.equal(JSON.parse(options.body).group, 4);
});
