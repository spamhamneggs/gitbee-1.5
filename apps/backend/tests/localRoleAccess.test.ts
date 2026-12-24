import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import cookieParser from "cookie-parser";
import { createHmac } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";

process.env.JWT_SECRET = "local-role-access-test-secret";
process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
process.env.COOKIE_NAME = "role_test_session";
const { prisma } = await import("../api/prisma/client.js");
const { default: authRoutes } = await import("../api/routes/auth/authRoutes.js");
const { default: apiRoutes } = await import("../api/routes/Routes.js");
const { AuthMiddleware } = await import("../api/middlewares/authMiddleware.js");
const { RoleMiddleware } = await import("../api/middlewares/roleMiddleware.js");
const { createLocalToken, createToken, normalizeRoles } = await import("../api/utils/auth/auth.js");
const { default: GroupService } = await import("../api/services/group/groupService.js");
const { default: ClassService } = await import("../api/services/class/classService.js");
const { default: ProjectService } = await import("../api/services/project/projectService.js");
const { default: ProjectDashboardService } = await import("../api/services/project/projectDashboardService.js");
const { default: OutstandingProjectService } = await import("../api/services/outstandingProject/outstandingProjectService.js");

const roles = ["Student", "Lecturer", "SCC", "HoP", "Admin"];
const account = {
  id: 1, email: "local@example.com", name: "Local User", role: "Admin",
  user_type: "staff", student_id: null, lecturer_code: "LOCAL1",
  binusian_id: null, credential_version: 0,
  microsoft_tenant_id: null as string | null, microsoft_subject: null as string | null,
};
let user: typeof account | null;
const app = express();
app.use(express.json(), cookieParser());
app.use("/api/auth", authRoutes);
app.get("/session", AuthMiddleware(), (_req, res) => res.sendStatus(200));
for (const role of roles) {
  // Real middleware chain; the final handler has no database side effects.
  app.get(`/${role}`, AuthMiddleware(), RoleMiddleware(role), (_req, res) => res.sendStatus(200));
}
app.get("/multiword", AuthMiddleware(), RoleMiddleware("Head of Program"), (_req, res) => res.sendStatus(200));
app.get("/wrong-multiword", AuthMiddleware(), RoleMiddleware("Program"), (_req, res) => res.sendStatus(200));
app.get("/resolved-user-id", AuthMiddleware(), RoleMiddleware("HoP"), (_req, res) =>
  res.json({ userId: res.locals.authUser.id }));
app.get("/non-string-cookie", (req, _res, next) => {
  req.cookies = { role_test_session: { token: "not-a-string" } };
  next();
}, AuthMiddleware(), (_req, res) => res.sendStatus(200));
app.use("/api", apiRoutes);
const original = prisma.user.findUnique;
beforeEach(() => {
  user = { ...account };
  prisma.user.findUnique = (async () => user) as typeof original;
});
afterEach(() => { prisma.user.findUnique = original; });
after(async () => prisma.$disconnect());
const cookieFor = (token: string) => `role_test_session=${token}`;
const signPayload = (payload: unknown) => {
  const header = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const input = `${header}.${body}`;
  const signature = createHmac("sha256", process.env.JWT_SECRET!).update(input).digest("base64url");
  return `${input}.${signature}`;
};

describe("local RoleMiddleware access", () => {
  it("enforces the five-role membership matrix for cookies and bearer tokens", async () => {
    for (const role of roles) {
      user = { ...account, role, user_type: role === "Student" ? "student" : "staff" };
      const token = createLocalToken(user).token;
      const membership = role === "Student" || role === "Lecturer" ? [role] : [role, "Lecturer"];
      for (const required of roles) {
        const expected = membership.includes(required) ? 200 : 403;
        assert.equal((await request(app).get(`/${required}`).set("Cookie", cookieFor(token))).status, expected, `${role} cookie -> ${required}`);
        assert.equal((await request(app).get(`/${required}`).set("Authorization", `Bearer ${token}`)).status, expected, `${role} bearer -> ${required}`);
      }
    }
  });

  it("resolves one database session for stacked authentication and role middleware", async () => {
    const token = createLocalToken(account).token;
    let lookups = 0;
    prisma.user.findUnique = (async () => {
      lookups += 1;
      return user;
    }) as typeof original;

    const response = await request(app).get("/Admin").set("Cookie", cookieFor(token));
    assert.equal(response.status, 200);
    assert.equal(lookups, 1);
  });

  it("uses the resolved account ID for legacy HoP dashboard and decision requests", async (t) => {
    user = { ...account, role: "HoP" };
    const token = jwt.sign({
      exp: Math.floor(Date.now() / 1000) + 3600,
      nim: "LOCAL1",
      email: account.email,
      role: ["HoP", "Lecturer"],
      activeRole: "HoP",
      credentialVersion: 0,
    }, process.env.JWT_SECRET!);

    const identity = await request(app).get("/resolved-user-id")
      .set("Cookie", cookieFor(token));
    assert.equal(identity.status, 200);
    assert.equal(identity.body.userId, account.id);

    t.mock.method(ProjectDashboardService, "getHopDashboard", async (_params, userId) => {
      assert.equal(userId, account.id);
      return { items: [], total: 0 };
    });
    const dashboard = await request(app).get("/api/project/hop/dashboard")
      .query({ major_id: "17", semester_id: "sem-1" })
      .set("Cookie", cookieFor(token));
    assert.equal(dashboard.status, 200, JSON.stringify(dashboard.body));

    t.mock.method(OutstandingProjectService, "recordDecision", async (_params, userId) => {
      assert.equal(userId, account.id);
      return "Project Successfully Finalized";
    });
    const decision = await request(app).post("/api/outstanding-project/hop/insert")
      .set("Cookie", cookieFor(token))
      .send({ project_id: 17, is_outstanding: 1 });
    assert.equal(decision.status, 200, JSON.stringify(decision.body));
  });

  it("allows Admins to read hidden project details but denies other roles", async (t) => {
    t.mock.method(ProjectService, "getAdminProjectDetail", async (projectId) => {
      assert.equal(projectId, 17);
      return [{ id: 17, is_disable: 1, assessment: null }];
    });

    const adminToken = createLocalToken(account).token;
    const adminResponse = await request(app).get("/api/project/admin/detail?id=17")
      .set("Cookie", cookieFor(adminToken));
    assert.equal(adminResponse.status, 200);
    assert.equal(adminResponse.body.data[0].is_disable, 1);
    assert.equal(adminResponse.body.data[0].assessment, null);

    user = { ...account, role: "Student", user_type: "student", student_id: "LOCAL1" };
    const studentToken = createLocalToken(user).token;
    const studentResponse = await request(app).get("/api/project/admin/detail?id=17")
      .set("Cookie", cookieFor(studentToken));
    assert.equal(studentResponse.status, 403);
  });

  it("lets only Admins hide a project, and only by naming the state they want", async (t) => {
    const saved: number[][] = [];
    t.mock.method(ProjectService, "setProjectVisibility", async (...args: number[]) => { saved.push(args); });
    const hide = (body: object, token: string) => request(app).patch("/api/project/admin/visibility")
      .set("Cookie", cookieFor(token)).send(body);

    const adminToken = createLocalToken(account).token;
    assert.equal((await hide({ project_id: 17, is_disable: 1 }, adminToken)).status, 200);
    assert.equal((await hide({ project_id: 17, is_disable: 0 }, adminToken)).status, 200);
    for (const body of [{}, { project_id: 17 }, { project_id: 17, is_disable: 2 }, { project_id: 17, is_disable: -1 },
      { project_id: 17, is_disable: 0.5 }, { project_id: 17, is_disable: 1.5 }, { project_id: 17, is_disable: "1" }, { project_id: 17, is_disable: null },
      { project_id: "17", is_disable: 1 }, { project_id: 0, is_disable: 1 }, { project_id: 1.5, is_disable: 1 }]) {
      assert.equal((await hide(body, adminToken)).status, 400, JSON.stringify(body));
    }
    const signedOut = await request(app).patch("/api/project/admin/visibility").send({ project_id: 17, is_disable: 1 });
    assert.equal(signedOut.status, 401);

    for (const role of ["Lecturer", "SCC", "HoP", "Student"]) {
      user = { ...account, role, ...(role === "Student" ? { user_type: "student", student_id: "LOCAL1" } : {}) };
      assert.equal((await hide({ project_id: 17, is_disable: 1 }, createLocalToken(user).token)).status, 403, role);
    }
    assert.deepEqual(saved, [[17, 1], [17, 0]]);
  });

  it("rejects absent, forged, expired and deleted-account sessions", async () => {
    const valid = createLocalToken(account).token;
    assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(valid))).status, 200);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const incompleteClaims = [
      jwt.sign({ exp, userId: 1, email: account.email }, process.env.JWT_SECRET!),
      jwt.sign({ exp, email: account.email, role: ["Admin"] }, process.env.JWT_SECRET!),
      jwt.sign({ exp, userId: 1, role: ["Admin"] }, process.env.JWT_SECRET!),
    ];
    for (const token of ["", "not-a-jwt", jwt.sign({ userId: 1 }, "wrong-secret"), jwt.sign({ userId: 1, exp: 1 }, process.env.JWT_SECRET!), ...incompleteClaims]) {
      assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(token))).status, 401);
    }
    user = null;
    assert.equal((await request(app).get("/session").set("Cookie", cookieFor(valid))).status, 401);
    assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(valid))).status, 401);
  });

  it("rejects malformed authorization inputs, payloads and identity or role claims", async () => {
    const valid = createLocalToken(account).token;
    assert.equal((await request(app).get("/session").set("Authorization", `bearer ${valid}`)).status, 200);
    assert.equal((await request(app).get("/session").set("Authorization", `Bearer   ${valid}`)).status, 200);
    assert.equal((await request(app).get("/session").set("Authorization", "Bearer ")).status, 401);
    assert.equal((await request(app).get("/non-string-cookie")).status, 401);

    for (const payload of ["not-an-object", [], null]) {
      assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(signPayload(payload)))).status, 401);
    }

    const validClaims = {
      exp: Math.floor(Date.now() / 1000) + 3600,
      userId: 1,
      nim: "LOCAL1",
      email: account.email,
      role: ["Admin", "Lecturer"],
    };
    assert.equal(
      (await request(app).get("/Admin").set("Cookie", cookieFor(signPayload(validClaims)))).status,
      200,
      "the unmodified claim fixture is a valid authorized session"
    );
    for (const userId of [0, -1, Number.NaN, "1"]) {
      const token = signPayload({ ...validClaims, userId });
      assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(token))).status, 401);
    }
    for (const email of ["", "   "]) {
      const token = signPayload({ ...validClaims, email });
      assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(token))).status, 401);
    }
    for (const role of ["", [], [""], [null, 123, "Admin"], ["__proto__"], ["constructor"], ["prototype"]]) {
      const token = signPayload({ ...validClaims, role });
      assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(token))).status, 401);
    }
  });

  it("preserves multi-word role claims as one role", async () => {
    const programRoles = normalizeRoles("Head of Program")!;
    const staffRoles = normalizeRoles("Admin Lecturer")!;
    assert.deepEqual(programRoles, ["Head of Program"]);
    assert.deepEqual(staffRoles, ["Admin Lecturer"]);
    assert.equal(programRoles.includes("Program"), false);
    assert.equal(staffRoles.includes("Admin"), false);
    assert.deepEqual(normalizeRoles("Student,Admin"), ["Student", "Admin"]);
    user = null;
    const token = jwt.sign({
      exp: Math.floor(Date.now() / 1000) + 3600,
      nim: "NIM1",
      email: "untracked@example.com",
      role: "Head of Program",
    }, process.env.JWT_SECRET!);
    assert.equal((await request(app).get("/multiword").set("Cookie", cookieFor(token))).status, 401);
    assert.equal((await request(app).get("/wrong-multiword").set("Cookie", cookieFor(token))).status, 401);
  });

  it("rejects untracked and unprovisioned SSO sessions", async () => {
    user = null;
    const staleStaffToken = jwt.sign({
      exp: Math.floor(Date.now() / 1000) + 3600,
      nim: "STAFF1",
      email: "deleted-staff@example.com",
      role: ["Admin", "Lecturer"],
      activeRole: "Admin",
      authMethod: "sso",
    }, process.env.JWT_SECRET!);
    for (const path of ["/session", "/Admin", "/Lecturer"]) {
      assert.equal((await request(app).get(path).set("Cookie", cookieFor(staleStaffToken))).status, 401, path);
    }

    const unprovisionedStudentToken = jwt.sign({
      exp: Math.floor(Date.now() / 1000) + 3600,
      nim: "STUDENT1",
      email: "unprovisioned@example.com",
      role: ["Student"],
      activeRole: "Student",
      authMethod: "sso",
      unprovisionedStudent: true,
      ssoVerificationVersion: 3,
      microsoftTenantId: "11111111-2222-4333-8444-555555555555",
      microsoftSubject: "test-microsoft-subject",
    }, process.env.JWT_SECRET!);
    for (const path of ["/session", "/Student", "/Admin"]) {
      assert.equal((await request(app).get(path).set("Cookie", cookieFor(unprovisionedStudentToken))).status, 401);
    }

    user = {
      ...account,
      email: "unprovisioned@example.com",
      role: "Student",
      user_type: "student",
      student_id: "STUDENT1",
    };
    assert.equal((await request(app).get("/Student").set("Cookie", cookieFor(unprovisionedStudentToken))).status, 401);
  });

  it("enforces role checks on the actual assessment route", async () => {
    user = { ...account, role: "Student", user_type: "student" };
    const token = createLocalToken(user).token;
    assert.equal(
      (await request(app).post("/api/assessment/insert").set("Cookie", cookieFor(token)).send({})).status,
      403,
    );
  });

  it("passes the authenticated student's NIM into group deletion authorization", async (t) => {
    user = {
      ...account,
      email: "student-owner@example.com",
      role: "Student",
      user_type: "student",
      student_id: "STUDENT-OWN",
      lecturer_code: null,
      microsoft_tenant_id: "11111111-2222-4333-8444-555555555555",
      microsoft_subject: "test-microsoft-subject",
    };
    const token = createToken(
      "STUDENT-OWN", "BN1", "Student", "student-owner@example.com",
      ["Student"], "", "Student", user.id, 0,
      "11111111-2222-4333-8444-555555555555", "test-microsoft-subject",
    ).token;
    t.mock.method(GroupService, "deleteGroup", async (_classRef, _group, studentId) => {
      assert.equal(studentId, "STUDENT-OWN");
      return { count: 1 };
    });

    const response = await request(app).patch("/api/group/lecturer/remove")
      .set("Cookie", cookieFor(token))
      .send({ semester_id: "sem", course_id: "course", class: "class", group: 4 });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  });

  it("passes the authenticated lecturer identity into group deletion authorization", async (t) => {
    user = { ...account };
    const token = createLocalToken(user).token;
    t.mock.method(GroupService, "deleteGroup", async (_classRef, _group, studentId, lecturerId) => {
      assert.equal(studentId, undefined);
      assert.equal(lecturerId, "LOCAL1");
      return { count: 1 };
    });

    const response = await request(app).patch("/api/group/lecturer/remove")
      .set("Cookie", cookieFor(token))
      .send({ semester_id: "sem", course_id: "course", class: "LA01", group: 4 });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  });

  it("binds student class, group and project reads to the authenticated NIM", async (t) => {
    const studentId = "STUDENT-OWN";
    user = {
      ...account,
      email: "student-owner@example.com",
      role: "Student",
      user_type: "student",
      student_id: studentId,
      lecturer_code: null,
      microsoft_tenant_id: "11111111-2222-4333-8444-555555555555",
      microsoft_subject: "test-microsoft-subject",
    };
    const token = createToken(
      studentId, "BN1", "Student", "student-owner@example.com",
      ["Student"], "", "Student", user.id, 0,
      "11111111-2222-4333-8444-555555555555", "test-microsoft-subject",
    ).token;
    t.mock.method(ClassService, "listStudentClasses", async (params) => {
      assert.equal(params.student_id, studentId);
      return [];
    });
    t.mock.method(ClassService, "listClassStudents", async (_params, requesterId) => {
      assert.equal(requesterId, studentId);
      return [];
    });
    t.mock.method(GroupService, "getStudentGroup", async (_classRef, requesterId) => {
      assert.equal(requesterId, studentId);
      return [];
    });
    t.mock.method(ProjectService, "listStudentClassProjects", async (params) => {
      assert.equal(params.student_id, studentId);
      return { updatedProjects: [], classTransactions: null };
    });
    t.mock.method(ProjectService, "listStudentProjects", async (requesterId) => {
      assert.equal(requesterId, studentId);
      return [];
    });

    const auth = { Cookie: cookieFor(token) };
    assert.equal((await request(app).get("/api/class/student/transaction")
      .set(auth).query({ semester_id: "sem", student_id: "OTHER" })).status, 403);
    assert.equal((await request(app).get("/api/group/student/current")
      .set(auth).query({ semester_id: "sem", course_id: "course", class: "LA01", student_id: "OTHER" })).status, 403);
    assert.equal((await request(app).get("/api/project/student/history")
      .set(auth).query({ semester_id: "sem", course_id: "course", class: "LA01", student_id: "OTHER" })).status, 403);
    assert.equal((await request(app).get("/api/project/student/all")
      .set(auth).query({ student_id: "OTHER" })).status, 403);

    assert.equal((await request(app).get("/api/class/student/transaction")
      .set(auth).query({ semester_id: "sem", student_id: studentId })).status, 200);
    assert.equal((await request(app).get("/api/class/student/list")
      .set(auth).query({ semester_id: "sem", course_id: "course", class: "LA01" })).status, 200);
    assert.equal((await request(app).get("/api/group/student/current")
      .set(auth).query({ semester_id: "sem", course_id: "course", class: "LA01", student_id: studentId })).status, 200);
    assert.equal((await request(app).get("/api/project/student/history")
      .set(auth).query({ semester_id: "sem", course_id: "course", class: "LA01", student_id: studentId })).status, 200);
    assert.equal((await request(app).get("/api/project/student/all")
      .set(auth).query({ student_id: studentId })).status, 200);
  });

  it("binds lecturer class lookups and graded-project reads to the authenticated lecturer", async (t) => {
    user = { ...account };
    t.mock.method(ClassService, "listLecturerCourses", async (params) => {
      assert.equal(params.lecturer_id, "LOCAL1");
      return [];
    });
    t.mock.method(ProjectService, "listLecturerGradedProjects", async (params) => {
      assert.equal(params.lecturer_id, "LOCAL1");
      return { items: [], total: 0 };
    });
    const token = createLocalToken(user).token;
    const auth = { Cookie: cookieFor(token) };

    assert.equal((await request(app).get("/api/class/lecturer/list-course")
      .set(auth).query({ semester_id: "sem", lecturer_id: "OTHER" })).status, 403);
    assert.equal((await request(app).get("/api/project/lecturer/all-reviewed")
      .set(auth).query({ lecturer_id: "OTHER" })).status, 403);
    assert.equal((await request(app).get("/api/class/lecturer/list-course")
      .set(auth).query({ semester_id: "sem", lecturer_id: "LOCAL1" })).status, 200);
    assert.equal((await request(app).get("/api/project/lecturer/all-reviewed")
      .set(auth).query({ lecturer_id: "LOCAL1" })).status, 200);
  });

  it("rejects sessions with stale membership or credential versions", async () => {
    const oldToken = createLocalToken(account).token;
    user = { ...account, role: "Student", user_type: "student" };
    assert.equal((await request(app).get("/Admin").set("Cookie", cookieFor(oldToken))).status, 401);
    assert.equal((await request(app).get("/Lecturer").set("Cookie", cookieFor(oldToken))).status, 401);
    assert.equal((await request(app).get("/Student").set("Cookie", cookieFor(oldToken))).status, 401);
    user.credential_version += 1;
    assert.equal((await request(app).get("/session").set("Cookie", cookieFor(oldToken))).status, 401);
    assert.equal((await request(app).get("/Student").set("Cookie", cookieFor(oldToken))).status, 401);
  });

  it("switches every multi-role staff account to Lecturer and back without Microsoft", async () => {
    for (const role of ["Admin", "SCC", "HoP"]) {
      user = { ...account, role };
      let cookie = cookieFor(createLocalToken(user).token);
      for (const target of ["Lecturer", role]) {
        const response = await request(app).post("/api/auth/login-local/role").set("Cookie", cookie).send({ role: target });
        assert.equal(response.status, 200);
        assert.equal(response.body.data.ActiveRole, target);
        assert.equal(response.body.data.MicrosoftToken, "");
        cookie = response.headers["set-cookie"]![0]!.split(";")[0]!;
        const payload = jwt.verify(cookie.slice("role_test_session=".length), process.env.JWT_SECRET!) as jwt.JwtPayload;
        assert.equal(payload.userId, user.id);
        assert.equal(payload.activeRole, target);
        assert.equal((await request(app).get(`/${role}`).set("Cookie", cookie)).status, 200);
        assert.equal((await request(app).get("/Lecturer").set("Cookie", cookie)).status, 200);
        assert.equal((await request(app).get("/Student").set("Cookie", cookie)).status, 403);
      }
    }
  });

  it("rejects unassigned role switches without issuing a replacement cookie", async () => {
    user = { ...account, role: "Student", user_type: "student" };
    const cookie = cookieFor(createLocalToken(user).token);
    for (const role of ["Admin", "Lecturer", "SCC", "HoP", "unknown"]) {
      const response = await request(app).post("/api/auth/login-local/role").set("Cookie", cookie).send({ role });
      assert.equal(response.status, 403);
      assert.equal(response.headers["set-cookie"], undefined);
      assert.equal((await request(app).get("/Student").set("Cookie", cookie)).status, 200);
    }
  });
});
