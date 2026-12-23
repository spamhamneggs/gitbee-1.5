import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { loadActionModule } from "./helpers/loadModule.mjs";

const { insertProject } = await loadActionModule(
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

test("project submission includes the student session cookie", async (t) => {
  let submitted;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    submitted = options;
    return Response.json({ status: true, data: { newProject: { id: 1 } } });
  });
  t.mock.method(console, "log", () => {});
  const result = await insertProject({
    lecturerId: "D1", studentLeaderId: "2702000001", title: "Project", description: "",
    semesterId: "semester", courseId: "COMP1", className: "T01", githubLink: "",
    projectLink: "", videoLink: "", gallery: [], categoryId: "1",
    selectedTechnologies: [], majorId: 37, group: 1,
  });
  assert.equal(result.success, true);
  assert.equal(submitted.credentials, "include");
  assert.equal(JSON.parse(submitted.body).student_leader_id, "2702000001");
  assert.equal(JSON.parse(submitted.body).major_id, 37);
  // The server takes the members from the reserved group, so none are sent.
  assert.equal("group_members" in JSON.parse(submitted.body), false);
});

test("submission failures show the API's reason instead of its generic failed label", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    status: false, message: "failed", errors: "The project has already been graded.",
  }, { status: 409 }));
  const result = await insertProject({
    lecturerId: "D1", studentLeaderId: "2702000001", title: "Project", description: "",
    semesterId: "semester", courseId: "COMP1", className: "T01", githubLink: "",
    projectLink: "", videoLink: "", gallery: [], categoryId: "1",
    selectedTechnologies: [], majorId: 6, group: 1,
  });
  assert.equal(result.success, false);
  assert.equal(result.message, "The project has already been graded.");
});
