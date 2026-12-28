// Pins the API surface: every route the backend serves, one router per resource.
// A route added, removed or renamed shows up here as a diff to review.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET ??= "route-table-test-secret";
const { default: routes, resourceRoutes } = await import("../api/routes/Routes.js");
const { default: CategoryService } = await import("../api/services/category/categoryService.js");
const { default: MajorService } = await import("../api/services/major/majorService.js");
const { default: TechnologyService } = await import("../api/services/technology/technologyService.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");
const { sessionCookieName } = await import("../api/utils/auth/sessionCookie.js");
const { prisma } = await import("../api/prisma/client.js");

interface RouteLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

const routeTable = Object.entries(resourceRoutes).flatMap(([prefix, router]) =>
  (router.stack as RouteLayer[]).flatMap((layer) => layer.route
    ? Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${prefix}${layer.route!.path}`)
    : [])
);

describe("API route table", () => {
  const app = express();
  app.use(cookieParser(), express.json());
  app.use("/api", routes);

  it("serves exactly the routes the app uses", () => {
    assert.deepEqual([...routeTable].sort(), [
      "POST /assessment/insert",

      "POST /auth/change-password",
      "POST /auth/login",
      "POST /auth/login-dev",
      "POST /auth/login-local",
      "POST /auth/login-local/role",
      "GET /auth/session",
      "POST /auth/session/role",
      "POST /auth/logout",

      "GET /category/all",
      "POST /category/admin/insert",
      "PATCH /category/admin/update",

      "GET /class/lecturer/list-course",
      "GET /class/lecturer/transaction",
      "GET /class/student/list",
      "GET /class/student/transaction",

      "PATCH /group/lecturer/remove",
      "GET /group/student/current",
      "POST /group/student/insert",

      "GET /major/all",

      "POST /outstanding-project/hop/insert",

      "GET /project/admin/dashboard",
      "GET /project/admin/detail",
      "PATCH /project/admin/visibility",
      "GET /project/all",
      "GET /project/detail",
      "GET /project/hop/dashboard",
      "GET /project/hop/majors",
      "POST /project/insert",
      "GET /project/lecturer/all-reviewed",
      "GET /project/lecturer/class",
      "GET /project/scc/dashboard",
      "GET /project/student/all",
      "GET /project/student/history",

      "POST /reviewed-project/scc/insert",

      "GET /semester/all",
      "GET /semester/current",

      "GET /technology/all",
      "POST /technology/admin/insert",
      "PATCH /technology/admin/update",

      "GET /user/admin/class-transaction-scopes",
      "DELETE /user/admin/class-transactions",
      "GET /user/admin/get-staff-accounts",
      "GET /user/admin/get-student",
      "GET /user/admin/get-student-accounts",
      "GET /user/admin/get-transaction",
      "GET /user/admin/get-user",
      "POST /user/admin/insert-user",
      "POST /user/admin/set-password",
      "GET /user/admin/student-enrolment-scopes",
      "DELETE /user/admin/student-enrolments",
      "PATCH /user/admin/update-role",
      "POST /user/admin/upload-staff-csv",
      "POST /user/admin/upload-student-csv",
      "POST /user/admin/upload-student-roster-csv",
      "POST /user/admin/upload-transaction-csv",
      "GET /user/admin/user-import-batches",
      "DELETE /user/admin/users",
    ].sort());
  });

  it("no longer serves the routes AR-11 found without a caller or the retired Excel routes", () => {
    for (const removed of [
      "GET /user/get-name", "GET /user/get-role", "GET /class/lecturer/check-finalize",
      "GET /reviewed-project/all", "GET /outstanding-project/all", "GET /status/all",
      "GET /technology/data", "POST /major/insert", "GET /group/lecturer/class-list",
      "GET /group/lecturer/class-group", "GET /deadline/check",
      "POST /user/admin/upload-user-excel",
      "POST /user/admin/upload-student-excel",
      "POST /user/admin/upload-transaction-excel",
      "PATCH /user/admin/remove-user-excel",
      "PATCH /user/admin/remove-student-excel",
      "PATCH /user/admin/remove-transaction-excel",
    ]) {
      assert.ok(!routeTable.includes(removed), `${removed} is still routed`);
    }
  });

  it("rejects unauthenticated requests on every non-public API route", async () => {
    const publicRoutes = new Set([
      "POST /auth/login",
      "POST /auth/login-dev",
      "POST /auth/login-local",
      "POST /auth/logout",
      "GET /category/all",
      "GET /major/all",
      "GET /project/all",
      "GET /project/detail",
      "GET /technology/all",
    ]);

    for (const entry of routeTable) {
      if (publicRoutes.has(entry)) continue;
      const [method, path] = entry.split(" ", 2);
      const call = request(app)[method!.toLowerCase() as "get" | "post" | "patch" | "delete"](`/api${path}`);
      const response = method === "GET" ? await call : await call.send({});
      assert.equal(response.status, 401, `${entry} accepted an unauthenticated request`);
    }
  });

  it("refuses signed-in users who aren't admins on every admin route", async (t) => {
    const users = prisma.user as Record<"findUnique", unknown>;
    const { findUnique } = users;
    t.after(() => { users.findUnique = findUnique; });
    const adminRoutes = routeTable.filter((route) => route.includes("/admin/"));
    assert.ok(adminRoutes.length > 0);
    const account = { id: 7, email: "user@example.com", name: "User", binusian_id: null, credential_version: 0 };
    const staff = { ...account, user_type: "staff", student_id: null, lecturer_code: "D0001" };
    for (const user of [
      { ...account, role: "Student", user_type: "student", student_id: "2702000001", lecturer_code: null },
      { ...staff, role: "Lecturer" },
      { ...staff, role: "SCC" },
      { ...staff, role: "HoP" },
    ]) {
      users.findUnique = async () => user;
      const cookie = `${sessionCookieName()}=${createLocalToken(user).token}`;
      for (const entry of adminRoutes) {
        const [method, path] = entry.split(" ", 2);
        const call = request(app)[method!.toLowerCase() as "get" | "post" | "patch" | "delete"](`/api${path}`).set("Cookie", cookie);
        const response = method === "GET" ? await call : await call.send({});
        assert.equal(response.status, 403, `${entry} accepted a ${user.role}`);
        assert.equal(response.body.errors, "Forbidden", `${entry} refused a ${user.role}, but not for the role`);
      }
    }
  });

  it("keeps the Explore filter lookups reachable without authentication", async (t) => {
    t.mock.method(CategoryService, "listCategories", async () => []);
    t.mock.method(MajorService, "listMajors", async () => []);
    t.mock.method(TechnologyService, "listTechnologies", async () => []);
    for (const path of ["/api/category/all", "/api/major/all", "/api/technology/all"]) {
      const response = await request(app).get(path);
      assert.equal(response.status, 200, `${path} should be public: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.status, true);
    }
  });

  it("keeps unmatched requests as 404s instead of applying route auth middleware", async () => {
    for (const path of [
      "/api/assessment/not-a-route",
      "/api/class/not-a-route",
      "/api/group/not-a-route",
      "/api/outstanding-project/not-a-route",
      "/api/project/not-a-route",
      "/api/reviewed-project/not-a-route",
      "/api/semester/not-a-route",
    ]) {
      assert.equal((await request(app).get(path)).status, 404, path);
    }
  });
});
