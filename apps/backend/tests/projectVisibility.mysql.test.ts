import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { errorHandler } from "../api/middlewares/errorMiddleware.js";
import { ProjectStatus } from "../api/services/project/projectStatus.js";
import { deleteProjectsInSemester, ensureProjectStatuses } from "./projectFixtures.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = databaseUrl ?? "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "project-visibility-test-secret";
process.env.COOKIE_NAME = "project_visibility_test";
const { prisma } = await import("../api/prisma/client.js");
const { default: routes } = await import("../api/routes/Routes.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");

const app = express();
app.use(express.json(), cookieParser());
app.use("/api", routes);
app.use(errorHandler);

const run = randomBytes(5).toString("hex");
const semesterId = `vis-${run}`;
const title = `Visibility ${run}`;
const nim = `VS-${run}`;
const lecturerCode = `VL-${run}`;
const classQuery = { semester_id: semesterId, course_id: `VC-${run}`, class: "VIS01" };

type Role = "Admin" | "Lecturer" | "SCC" | "HoP" | "Student";
const tokens = new Map<Role, string>();
const userIds: number[] = [];
let categoryId = 0;
let majorId = 0;
let projectId = 0;

const signIn = async (role: Role) => {
  const user = await prisma.user.create({ data: {
    email: `${role.toLowerCase()}-${run}@visibility.example.test`, name: `${role} ${run}`, role,
    ...(role === "Student"
      ? { user_type: "student", student_id: nim }
      : { user_type: "staff", lecturer_code: role === "Lecturer" ? lecturerCode : `V${role}-${run}` }),
    ...(role === "HoP" ? { hopMajors: { create: { major_id: majorId } } } : {}),
  } });
  userIds.push(user.id);
  tokens.set(role, createLocalToken(user).token);
};

const read = async (path: string, query: object, role?: Role) => {
  const get = request(app).get(`/api/project/${path}`).query(query);
  const response = await (role ? get.set("Authorization", `Bearer ${tokens.get(role)}`) : get);
  assert.equal(response.status, 200, `${path}: ${JSON.stringify(response.body)}`);
  return response.body.data;
};

/** Everyone's answer about the project: its is_disable, or "not listed". */
const seenBy = async () => {
  const [explore, exploreById, course, portfolio, classPage, history, scc, hop, adminDashboard, admin] = await Promise.all([
    read("all", { search: title }),
    read("detail", { id: projectId }),
    read("student/history", { ...classQuery, student_id: nim }, "Student"),
    read("student/all", { student_id: nim }, "Student"),
    read("lecturer/class", classQuery, "Lecturer"),
    read("lecturer/all-reviewed", { semester_id: semesterId, lecturer_id: lecturerCode }, "Lecturer"),
    read("scc/dashboard", { semester_id: semesterId, list: "reviewed" }, "SCC"),
    read("hop/dashboard", { semester_id: semesterId, major_id: majorId, list: "not reviewed" }, "HoP"),
    read("admin/dashboard", { semester_id: semesterId, list: "reviewed" }, "Admin"),
    read("admin/detail", { id: projectId }, "Admin"),
  ]);
  const lists = {
    "Explore": explore.items,
    "Explore, opened by id": exploreById,
    "the student's course page": course.updatedProjects,
    "the student's portfolio": portfolio,
    "the lecturer's class page": classPage.updatedProjects,
    "the lecturer's history": history.items,
    "the SCC dashboard": scc.items,
    "the HoP dashboard": hop.items,
    "the admin dashboard": adminDashboard.items,
    "the admin's page": admin,
  };
  return Object.fromEntries(Object.entries(lists).map(([page, projects]) =>
    [page, projects.find((project: { id: number }) => project.id === projectId)?.is_disable ?? "not listed"]));
};

const setVisibility = (isDisable: number, id = projectId) => request(app).patch("/api/project/admin/visibility")
  .set("Authorization", `Bearer ${tokens.get("Admin")}`)
  .send({ project_id: id, is_disable: isDisable });

before(async () => {
  if (!databaseUrl) return;
  await ensureProjectStatuses(prisma);
  categoryId = (await prisma.category.create({ data: { name: `category-${run}` } })).id;
  majorId = (await prisma.major.create({ data: { name: `major-${run}` } })).id;
  for (const role of ["Admin", "Lecturer", "SCC", "HoP", "Student"] as const) await signIn(role);
  await prisma.classTransaction.create({ data: {
    semester_id: semesterId, course_code: classQuery.course_id, course_name: "Visibility", location: "Test",
    lecturer_code: lecturerCode, lecturer_name: "Lecturer", class: classQuery.class,
  } });
  // Reviewed and recommended, so every page that lists projects has it.
  projectId = (await prisma.project.create({ data: {
    lecturer_id: lecturerCode, student_leader_id: nim, is_disable: 0,
    projectDetail: { create: {
      ...classQuery, title, group: 1, status_id: ProjectStatus.Reviewed, category_id: categoryId, major_id: majorId,
      github_link: "", project_link: "", documentation: "", description: "", thumbnail: "",
    } },
    projectGroups: { create: { student_id: nim, student_name: nim, student_binusian_id: nim } },
    assessment: { create: { grade: 5, reason: "fixture" } },
    reviewedProject: { create: { is_recommended: 1, feedback: "" } },
  } })).id;
});

after(async () => {
  if (databaseUrl) {
    await deleteProjectsInSemester(prisma, semesterId);
    await prisma.classTransaction.deleteMany({ where: { semester_id: semesterId } });
    await prisma.hoPMajor.deleteMany({ where: { major_id: majorId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.major.deleteMany({ where: { id: majorId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
  }
  await prisma.$disconnect();
});

describe("hiding a project against MySQL", {
  skip: databaseUrl ? false : "set TEST_DATABASE_URL to a migrated test database",
}, () => {
  beforeEach(async () => {
    await prisma.project.update({ where: { id: projectId }, data: { is_disable: 0 } });
  });

  it("takes a project off Explore, and marks it for everyone who works with it", async () => {
    const shown = await seenBy();
    assert.deepEqual(new Set(Object.values(shown)), new Set([0]), JSON.stringify(shown));

    assert.equal((await setVisibility(1)).status, 200);
    assert.deepEqual(await seenBy(), {
      "Explore": "not listed",
      "Explore, opened by id": "not listed",
      "the student's course page": 1,
      "the student's portfolio": 1,
      "the lecturer's class page": 1,
      "the lecturer's history": 1,
      "the SCC dashboard": 1,
      "the HoP dashboard": 1,
      "the admin dashboard": 1,
      "the admin's page": 1,
    });

    assert.equal((await setVisibility(0)).status, 200);
    assert.deepEqual(await seenBy(), shown);
  });

  it("ends in the state that was asked for, however many requests ask for it", async () => {
    for (const isDisable of [1, 0]) {
      // Six at once, then one more that finds the project already in that state.
      for (const requests of [6, 1]) {
        const replies = await Promise.all(Array.from({ length: requests }, () => setVisibility(isDisable)));
        for (const reply of replies) assert.equal(reply.status, 200, JSON.stringify(reply.body));
        const saved = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
        assert.equal(saved.is_disable, isDisable);
      }
    }
  });

  it("answers 404 for a project that doesn't exist", async () => {
    assert.equal((await setVisibility(1, 2_147_483_647)).status, 404);
  });
});
