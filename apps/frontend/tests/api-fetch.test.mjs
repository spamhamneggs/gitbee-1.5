import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { apiFetchModuleUrl, loadActionModule } from "./helpers/loadModule.mjs";

const { apiFetch, extractApiError } = await import(apiFetchModuleUrl);

let previousApi;
beforeEach(() => {
  previousApi = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api/";
});
afterEach(() => {
  if (previousApi === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
  else process.env.NEXT_PUBLIC_BACKEND_API = previousApi;
});

test("extractApiError handles every backend error envelope shape", () => {
  assert.equal(extractApiError("Forbidden", "failed", "Fallback"), "Forbidden");
  assert.equal(
    extractApiError(["name is required", "email is invalid"], "failed", "Fallback"),
    "name is required, email is invalid"
  );
  assert.equal(
    extractApiError(
      [
        { field: "email", message: "Invalid email" },
        { field: "$", message: "Invalid request body" },
      ],
      "failed",
      "Fallback"
    ),
    "email: Invalid email, Invalid request body"
  );
  assert.equal(
    extractApiError({ message: "Conflict detected" }, "failed", "Fallback"),
    "Conflict detected"
  );
  // Generic "failed" envelope message must fall back to the caller fallback.
  assert.equal(extractApiError(undefined, "failed", "Fallback"), "Fallback");
  assert.equal(extractApiError(null, "Failed", "Fallback"), "Fallback");
  assert.equal(extractApiError(undefined, "Custom API note", "Fallback"), "Custom API note");
});

test("apiFetch always returns { success, data?, message?, status } across success, error, non-JSON, network, and abort", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args.join(" ")));

  let handler;
  t.mock.method(globalThis, "fetch", async (url, init) => handler(url, init));

  // 1. Success with params (omits undefined/null, encodes special chars, sends credentials)
  let captured;
  handler = async (url, init) => {
    captured = { url: new URL(url), init };
    return Response.json({ status: true, message: "successful", data: [{ id: 1 }] });
  };
  const ok = await apiFetch("project/admin/dashboard", {
    params: { search: "C++ & AI", semester_id: undefined, majorFilter: "3" },
  });
  assert.deepEqual(ok, { success: true, data: [{ id: 1 }], status: 200 });
  assert.equal(captured.url.pathname, "/api/project/admin/dashboard");
  assert.equal(captured.url.searchParams.get("search"), "C++ & AI");
  assert.equal(captured.url.searchParams.has("semester_id"), false);
  assert.equal(captured.url.searchParams.get("majorFilter"), "3");
  assert.equal(captured.init.credentials, "include");

  // 2. Backend ZodError array envelope ({ field, message }[])
  handler = async () =>
    Response.json(
      {
        status: false,
        message: "failed",
        errors: [{ field: "group", message: "Expected number, received string" }],
        data: null,
      },
      { status: 400 }
    );
  const zodFail = await apiFetch("group/lecturer/remove", { method: "PATCH", body: { group: 1 } });
  assert.deepEqual(zodFail, {
    success: false,
    message: "group: Expected number, received string",
    status: 400,
  });

  // 3. Non-JSON HTML error page
  handler = async () =>
    new Response("<html><body>Bad Gateway</body></html>", {
      status: 502,
      headers: { "Content-Type": "text/html" },
    });
  const htmlFail = await apiFetch("category/all", { fallbackMessage: "Load failed." });
  assert.deepEqual(htmlFail, { success: false, message: "Load failed.", status: 502 });

  // 4. Corrupted JSON body with JSON content-type
  handler = async () =>
    new Response("{not-json", {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  const badJsonFail = await apiFetch("category/all", { fallbackMessage: "Load failed." });
  assert.deepEqual(badJsonFail, { success: false, message: "Load failed.", status: 500 });

  // 5. Network failure
  handler = async () => {
    throw new TypeError("Failed to fetch");
  };
  const netFail = await apiFetch("category/all");
  assert.deepEqual(netFail, {
    success: false,
    message: "Couldn't reach the server. Please try again.",
    status: 0,
  });

  // 6. Abort suppresses console warning and returns status 0
  const warnCountBeforeAbort = warnings.length;
  const controller = new AbortController();
  controller.abort();
  handler = async (_url, init) => {
    assert.equal(init.signal.aborted, true);
    throw new DOMException("The operation was aborted.", "AbortError");
  };
  const aborted = await apiFetch("project/all", { signal: controller.signal });
  assert.deepEqual(aborted, { success: false, message: "Request cancelled.", status: 0 });
  assert.equal(warnings.length, warnCountBeforeAbort);

  // 7. Missing NEXT_PUBLIC_BACKEND_API fails fast without calling fetch
  delete process.env.NEXT_PUBLIC_BACKEND_API;
  let fetchCalled = false;
  handler = async () => {
    fetchCalled = true;
    return Response.json({ status: true, data: [] });
  };
  const noConfig = await apiFetch("category/all", { fallbackMessage: "Config missing." });
  assert.equal(fetchCalled, false);
  assert.deepEqual(noConfig, { success: false, message: "Config missing.", status: 0 });
});

test("every action file returns a failure object instead of undefined on network and backend errors (AR-13)", async (t) => {
  t.mock.method(console, "warn", () => {});

  const [
    dashboardAdmin,
    detailAdmin,
    manageCategories,
    manageStudent,
    manageTransactions,
    manageUsers,
    dashboardHop,
    courseLecturer,
    dashboardLecturer,
    historyLecturer,
    dashboardScc,
    studentCourse,
    studentDashboard,
    studentProfile,
    explore,
  ] = await Promise.all([
    loadActionModule("../src/app/(pages)/(admin)/dashboard-admin/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/detail-admin-project/[id]/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/manage-categories/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/manage-student/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/manage-transactions/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/manage-users/actions.tsx"),
    loadActionModule("../src/app/(pages)/(hop)/dashboard-hop/actions.tsx"),
    loadActionModule("../src/app/(pages)/(lecturer)/course-lecturer/actions.tsx"),
    loadActionModule("../src/app/(pages)/(lecturer)/dashboard-lecturer/action.tsx"),
    loadActionModule("../src/app/(pages)/(lecturer)/history-lecturer/action.tsx"),
    loadActionModule("../src/app/(pages)/(scc)/dashboard-scc/actions.tsx"),
    loadActionModule("../src/app/(pages)/(student)/course/actions.tsx"),
    loadActionModule("../src/app/(pages)/(student)/dashboard/action.tsx"),
    loadActionModule("../src/app/(pages)/(student)/profile/actions.tsx"),
    loadActionModule("../src/app/(pages)/explore/actions.tsx"),
  ]);

  const sampleFile = new File(["nim,name\n"], "test.csv", { type: "text/csv" });
  const calls = [
    () => dashboardAdmin.getAllCategory(),
    () => dashboardAdmin.getAllMajor(),
    () => dashboardAdmin.getAllSemester(),
    () => dashboardAdmin.getCurrentSemester(),
    () => dashboardAdmin.getAllProjects("q", "1", "2", "2026-1", "submitted", 1),
    () => dashboardAdmin.getProjectById("1"),
    () => detailAdmin.getAllCategory(),
    () => detailAdmin.getAllMajor(),
    () => detailAdmin.getAllTech(),
    () => detailAdmin.getProjectDetail("1"),
    () => detailAdmin.setProjectVisibility("1", 1),
    () => manageCategories.getAllCategory(),
    () => manageCategories.getAllTech(),
    () => manageCategories.AddCategory("AI"),
    () => manageCategories.AddTech("Rust"),
    () => manageCategories.UpdateCategory("1", "AI"),
    () => manageCategories.UpdateTechnologies("1", "Rust"),
    () => manageStudent.uploadStudentsCsv(sampleFile),
    () => manageStudent.uploadStudentRosterCsv(sampleFile),
    () => manageStudent.getStudentEnrolmentScopes(),
    () => manageStudent.deleteStudentEnrolments({ semester_id: "2026-1", confirm: false }),
    () => manageTransactions.getAllCategory(),
    () => manageTransactions.getAllMajor(),
    () => manageTransactions.getAllTech(),
    () => manageTransactions.getAllTransactions("q", 1),
    () => manageTransactions.getClassTransactionScopes(),
    () => manageTransactions.uploadTransactionsCsv(sampleFile),
    () => manageTransactions.deleteClassTransactions({ semester_id: "2026-1", confirm: false }),
    () => manageUsers.getAllMajor(),
    () => manageUsers.updateUserRole("1", "Admin"),
    () => manageUsers.uploadUsersCsv(sampleFile, "staff"),
    () => manageUsers.getUserImportBatches(),
    () => manageUsers.deleteImportedUsers({ import_batch_id: "batch-1", confirm: false }),
    () => dashboardHop.getAllCategory(),
    () => dashboardHop.getAllMajor(),
    () => dashboardHop.getAllTech(),
    () => dashboardHop.getAllProjects("q", "1", "2026-1", "reviewed", 1),
    () => dashboardHop.setProjectStatus("1", 1),
    () => courseLecturer.getAllGroupByClass("2026-1", "COMP1", "LA01"),
    () => courseLecturer.deleteGroup("2026-1", "COMP1", "LA01", "2"),
    () => courseLecturer.finalizeClassProject("2026-1", "COMP1", "LA01", "D001", []),
    () => dashboardLecturer.getTranscationByLecturer("2026-1", "D001", "COMP1"),
    () => dashboardLecturer.getCoursesByLecturer("2026-1", "D001"),
    () => historyLecturer.getAllSemester(),
    () => historyLecturer.getCurrentSemester(),
    () => historyLecturer.getHistoryByLecturer("2026-1", "D001", "q", 1),
    () => dashboardScc.getAllMajor(),
    () => dashboardScc.getAllSemester(),
    () => dashboardScc.getCurrentSemester(),
    () => dashboardScc.getAllProjects("q", "1", "2026-1", "reviewed", 1),
    () => dashboardScc.setProjectStatus("1", 1),
    () => studentCourse.getAllCategory(),
    () => studentCourse.getAllTech(),
    () => studentCourse.createGroup({ semester_id: "2026-1", course_id: "COMP1", class_id: "LA01", student_ids: ["2702"] }),
    () => studentCourse.deleteGroup("2026-1", "COMP1", "LA01", "2"),
    () => studentCourse.getProjectDetail("2026-1", "COMP1", "LA01", "2702"),
    () => studentCourse.getGroupDetail("2026-1", "COMP1", "LA01", "2702"),
    () => studentCourse.getStudentDataInClass("2026-1", "COMP1", "LA01"),
    () => studentDashboard.getAllSemester(),
    () => studentDashboard.getCurrentSemester(),
    () => studentDashboard.getTranscationByStudent("2026-1", "2702"),
    () => studentProfile.getCurrStudentProject("2702"),
    () => explore.getAllCategory(),
    () => explore.getAllMajor(),
    () => explore.getAllTech(),
    () => explore.getAllProjects("q", "1", "2", "3", 1),
    () => explore.getProjectById("1"),
  ];

  // Network error: every call must return { success: false, message, status: 0 }
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  for (const call of calls) {
    const result = await call();
    assert.ok(result && typeof result === "object", "Action must not return undefined");
    assert.equal(result.success, false);
    assert.equal(typeof result.message, "string");
    assert.ok(result.message.length > 0);
    assert.equal(result.status, 0);
  }

  // Backend error envelope: every call must return { success: false, message, status: 500 }
  globalThis.fetch.mock.mockImplementation(async () =>
    Response.json(
      { status: false, message: "failed", errors: "Database offline", data: null },
      { status: 500 }
    )
  );
  for (const call of calls) {
    const result = await call();
    assert.equal(result.success, false);
    assert.equal(result.status, 500);
    assert.notEqual(result.message, "failed");
  }
});

test("endpoint payload fixes match the refactored backend schemas", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url: new URL(url), init });
    return Response.json({ status: true, message: "successful", data: [] });
  });

  const [courseLecturer, studentCourse, dashboardAdmin, detailAdmin] = await Promise.all([
    loadActionModule("../src/app/(pages)/(lecturer)/course-lecturer/actions.tsx"),
    loadActionModule("../src/app/(pages)/(student)/course/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/dashboard-admin/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/detail-admin-project/[id]/actions.tsx"),
  ]);

  // 1. deleteGroup sends numeric group matching z.number().int().positive()
  await courseLecturer.deleteGroup("2026-1", "COMP1", "LA01", "7");
  assert.equal(JSON.parse(requests.at(-1).init.body).group, 7);

  await studentCourse.deleteGroup("2026-1", "COMP1", "LA01", "3");
  assert.equal(JSON.parse(requests.at(-1).init.body).group, 3);

  // 2. insertProject coerces technology_ids to numbers and keeps gallery as array
  await studentCourse.insertProject({
    lecturerId: "D001",
    studentLeaderId: "2702",
    title: "GitBee",
    description: "Description",
    semesterId: "2026-1",
    courseId: "COMP1",
    className: "LA01",
    githubLink: "https://github.com/a/b",
    projectLink: "https://example.com",
    videoLink: "",
    gallery: [],
    categoryId: "5",
    selectedTechnologies: ["1", "", "4"],
    majorId: 2,
    groupMembersId: ["2702"],
    group: 1,
  });
  const submitBody = JSON.parse(requests.at(-1).init.body);
  assert.deepEqual(submitBody.technology_ids, [1, 4]);
  assert.deepEqual(submitBody.gallery, []);
  assert.equal(submitBody.category_id, 5);

  // 3. dashboard-admin getAllProjects omits undefined semester_id
  await dashboardAdmin.getAllProjects("hello & world", "", "", undefined, "submitted", 1);
  assert.equal(requests.at(-1).url.searchParams.get("search"), "hello & world");
  assert.equal(requests.at(-1).url.searchParams.has("semester_id"), false);

  // 4. setProjectVisibility names the state it wants, so it can be repeated (AR-12)
  await detailAdmin.setProjectVisibility("42", 1);
  assert.equal(requests.at(-1).url.pathname, "/api/project/admin/visibility");
  assert.equal(requests.at(-1).init.method, "PATCH");
  assert.deepEqual(JSON.parse(requests.at(-1).init.body), { project_id: 42, is_disable: 1 });
});

test("every paged list asks for its page, its page size and the list to show (GB-11)", async (t) => {
  const [explore, dashboardAdmin, dashboardScc, dashboardHop, historyLecturer, manageTransactions] = await Promise.all([
    loadActionModule("../src/app/(pages)/explore/actions.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/dashboard-admin/actions.tsx"),
    loadActionModule("../src/app/(pages)/(scc)/dashboard-scc/actions.tsx"),
    loadActionModule("../src/app/(pages)/(hop)/dashboard-hop/actions.tsx"),
    loadActionModule("../src/app/(pages)/(lecturer)/history-lecturer/action.tsx"),
    loadActionModule("../src/app/(pages)/(admin)/manage-transactions/actions.tsx"),
  ]);
  const answers = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    answers.push(new URL(url));
    return Response.json({ status: true, message: "successful", data: null });
  });
  const lists = [
    [
      () => explore.getAllProjects("q", "1", "2", "3", 4),
      "/api/project/all", { search: "q", categoryFilter: "1", majorFilter: "2", technologyFilter: "3", page: "4", pageSize: "12" },
    ],
    [
      () => dashboardAdmin.getAllProjects("q", "1", "2", "2026-1", "graded", 4),
      "/api/project/admin/dashboard", { search: "q", categoryFilter: "1", majorFilter: "2", semester_id: "2026-1", list: "graded", page: "4", pageSize: "20" },
    ],
    [
      () => dashboardScc.getAllProjects("q", "1", "2026-1", "not reviewed", 4),
      "/api/project/scc/dashboard", { search: "q", major_id: "1", semester_id: "2026-1", list: "not reviewed", page: "4", pageSize: "12" },
    ],
    [
      () => dashboardHop.getAllProjects("q", "1", "2026-1", "not reviewed", 4),
      "/api/project/hop/dashboard", { search: "q", major_id: "1", semester_id: "2026-1", list: "not reviewed", page: "4", pageSize: "12" },
    ],
    [
      () => historyLecturer.getHistoryByLecturer("2026-1", "D001", "q", 4),
      "/api/project/lecturer/all-reviewed", { semester_id: "2026-1", lecturer_id: "D001", search: "q", page: "4", pageSize: "20" },
    ],
    [() => manageTransactions.getAllTransactions("q", 4), "/api/user/admin/get-transaction", { search: "q", page: "4", pageSize: "20" }],
  ];
  for (const [load, pathname, params] of lists) {
    // A page without a list can't be shown, so an answer without data counts as a failure.
    assert.equal((await load()).success, false, pathname);
    assert.equal(answers.at(-1).pathname, pathname);
    assert.deepEqual(Object.fromEntries(answers.at(-1).searchParams), params);
  }

  // The removal dialog can do without suggestions, so there the lists are empty.
  assert.deepEqual((await manageTransactions.getClassTransactionScopes()).data, { semesterIds: [], importBatchIds: [] });
  assert.equal(answers.at(-1).pathname, "/api/user/admin/class-transaction-scopes");
});
