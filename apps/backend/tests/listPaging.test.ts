// The page and pageSize parameters every growing list takes (GB-11). Database-free:
// the services are stubbed, so this covers the HTTP contract of each endpoint.
// projectLists.mysql.test.ts and rosterLists.mysql.test.ts run the real queries.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { errorHandler } from "../api/middlewares/errorMiddleware.js";

process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "list-paging-test-secret";
process.env.COOKIE_NAME = "list_paging_test";

const { prisma } = await import("../api/prisma/client.js");
const { default: routes } = await import("../api/routes/Routes.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");
const { default: ProjectService } = await import("../api/services/project/projectService.js");
const { default: ProjectDashboardService } = await import("../api/services/project/projectDashboardService.js");
const { default: ClassRosterService } = await import("../api/services/class/classRosterService.js");
const { default: UserService } = await import("../api/services/user/userService.js");

const app = express();
app.use(cookieParser());
app.use("/api", routes);
app.use(errorHandler);

const accounts = (["Admin", "SCC", "HoP", "Lecturer"] as const).map((role, index) => ({
  id: index + 1, email: `${role}@example.com`, name: role, role, user_type: "staff",
  student_id: null, binusian_id: null, lecturer_code: `D500${index}`, credential_version: 0,
}));
const lecturerId = "D5003";

interface List {
  path: string;
  role?: (typeof accounts)[number]["role"];
  service: object;
  method: string;
  query?: Record<string, string>;
  pageSize: number;
  max: number;
}
const projects = { pageSize: 20, max: 50 };
const rows = { pageSize: 50, max: 200 };
const lists: List[] = [
  { path: "project/all", service: ProjectService, method: "listExploreProjects", ...projects },
  { path: "project/admin/dashboard", role: "Admin", service: ProjectDashboardService, method: "getAdminDashboard", ...projects },
  { path: "project/scc/dashboard", role: "SCC", service: ProjectDashboardService, method: "getSccDashboard", query: { semester_id: "S1" }, ...projects },
  { path: "project/hop/dashboard", role: "HoP", service: ProjectDashboardService, method: "getHopDashboard", query: { semester_id: "S1", major_id: "1" }, ...projects },
  { path: "project/lecturer/all-reviewed", role: "Lecturer", service: ProjectService, method: "listLecturerGradedProjects", query: { lecturer_id: lecturerId }, ...projects },
  { path: "user/admin/get-transaction", role: "Admin", service: ClassRosterService, method: "listClassTransactions", ...rows },
  { path: "user/admin/get-student", role: "Admin", service: ClassRosterService, method: "listStudentEnrolments", ...rows },
  // Grouped by role, so its callers get as much of each group as one page allows.
  { path: "user/admin/get-user", role: "Admin", service: UserService, method: "listUsersByRole", pageSize: 200, max: 200 },
];

const calls: { page: unknown; pageSize: unknown; list?: unknown }[] = [];
const restores: (() => void)[] = [];
function stub(target: object, key: string, value: unknown) {
  const object = target as Record<string, unknown>;
  const original = object[key];
  object[key] = value;
  restores.push(() => { object[key] = original; });
}

const read = (list: List, query: Record<string, string> = {}) => {
  const get = request(app).get(`/api/${list.path}`).query({ ...list.query, ...query });
  const account = accounts.find(({ role }) => role === list.role);
  return account ? get.set("Authorization", `Bearer ${createLocalToken(account).token}`) : get;
};

beforeEach(() => {
  calls.length = 0;
  stub(prisma.user, "findUnique", async ({ where }: { where: { id?: number } }) =>
    accounts.find(({ id }) => id === where.id) ?? null);
  for (const { service, method } of lists) {
    stub(service, method, async (params: (typeof calls)[number]) => { calls.push(params); return "stubbed"; });
  }
});
afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
});
after(async () => prisma.$disconnect());

describe("paged lists", () => {
  for (const list of lists) {
    it(`GET ${list.path} reads one page, of at most ${list.max}`, async () => {
      for (const [query, expected] of [
        [{}, { page: 1, pageSize: list.pageSize }],
        [{ page: "3", pageSize: String(list.max) }, { page: 3, pageSize: list.max }],
        // The furthest page: one row, after skipping 2^32 - 1 of them.
        [{ page: "4294967296", pageSize: "1" }, { page: 4294967296, pageSize: 1 }],
      ] as [Record<string, string>, { page: number; pageSize: number }][]) {
        const response = await read(list, query);
        assert.equal(response.status, 200, JSON.stringify(response.body));
        const { page, pageSize } = calls.at(-1)!;
        assert.deepEqual({ page, pageSize }, expected);
      }
      assert.equal(calls.length, 3);

      for (const query of [
        { page: "0" }, { page: "-1" }, { page: "1.5" }, { page: "two" }, { page: "" },
        { pageSize: "0" }, { pageSize: "-5" }, { pageSize: "2.5" }, { pageSize: "all" }, { pageSize: String(list.max + 1) },
        // Prisma wraps a skip of 2^32 round to 0, which would show page 1 again.
        { page: "4294967297", pageSize: "1" },
      ] as Record<string, string>[]) {
        const response = await read(list, query);
        assert.equal(response.status, 400, `${JSON.stringify(query)} was accepted`);
      }
      assert.equal(calls.length, 3, "a bad page never reaches the service");
    });
  }

  it("a dashboard reads the list it is asked for, and otherwise the one its page opens with", async () => {
    for (const [path, opensWith, names] of [
      ["project/admin/dashboard", "submitted", ["submitted", "graded", "reviewed", "outstanding"]],
      ["project/scc/dashboard", "not reviewed", ["reviewed", "not reviewed"]],
      ["project/hop/dashboard", "not reviewed", ["reviewed", "not reviewed"]],
    ] as const) {
      const dashboard = lists.find((list) => list.path === path)!;
      assert.equal((await read(dashboard)).status, 200);
      assert.equal(calls.at(-1)!.list, opensWith, path);
      for (const name of names) {
        assert.equal((await read(dashboard, { list: name })).status, 200);
        assert.equal(calls.at(-1)!.list, name, path);
      }
      const before = calls.length;
      for (const name of ["", "everything", "Reviewed"]) {
        assert.equal((await read(dashboard, { list: name })).status, 400, `${path} accepted list=${name}`);
      }
      assert.equal(calls.length, before);
    }
  });
});
