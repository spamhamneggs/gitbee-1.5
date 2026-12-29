// The paged project lists against a real database: every project shows up on
// exactly one page, the totals count all of them, and a longer page doesn't take
// more queries (GB-11, AR-15, AR-16).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { errorHandler } from "../api/middlewares/errorMiddleware.js";
import { ProjectStatus } from "../api/services/project/projectStatus.js";
import { deleteProjectsInSemester, ensureProjectStatuses } from "./projectFixtures.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
// One connection, so that its statement counter sees every query this file makes
// and none that other test files make at the same time.
const url = new URL(databaseUrl ?? "mysql://test:test@127.0.0.1:3306/test");
url.searchParams.set("connectionLimit", "1");
process.env.DATABASE_URL = url.href;
process.env.JWT_SECRET = "project-lists-test-secret";
process.env.COOKIE_NAME = "project_lists_test";
const { prisma } = await import("../api/prisma/client.js");
const { default: routes } = await import("../api/routes/Routes.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");

const app = express();
app.use(express.json(), cookieParser());
app.use("/api", routes);
app.use(errorHandler);

const run = randomBytes(5).toString("hex");
const semesterId = `lists-${run}`;
const otherSemesterId = `lists-other-${run}`;
const lecturerCode = `LL-${run}`;
const courseId = `LC-${run}`;

const { Submitted, Graded, Reviewed, Finalized } = ProjectStatus;
// Project 0 is the oldest. The lists below name projects by their position here.
const specs: { status: number; grade?: number; recommended?: number; outstanding?: number; elsewhere?: "major" | "semester"; otherCategory?: boolean }[] = [
  { status: Submitted }, { status: Submitted }, { status: Submitted },
  { status: Graded, grade: 3, otherCategory: true }, { status: Graded, grade: 5 }, { status: Graded, grade: 4, otherCategory: true }, { status: Graded, grade: 5 },
  { status: Reviewed, grade: 5, recommended: 1 }, { status: Reviewed, grade: 4, recommended: 1 },
  { status: Reviewed, grade: 5, recommended: 1 }, { status: Reviewed, grade: 4, recommended: 0 },
  { status: Finalized, grade: 5, recommended: 1, outstanding: 0 },
  { status: Finalized, grade: 5, recommended: 1, outstanding: 1 },
  { status: Finalized, grade: 5, recommended: 1, outstanding: 1 },
  { status: Reviewed, grade: 4, recommended: 1, elsewhere: "major" },
  { status: Finalized, grade: 5, recommended: 1, outstanding: 0, elsewhere: "major", otherCategory: true },
  { status: Graded, grade: 4, elsewhere: "semester" },
  { status: Reviewed, grade: 4, recommended: 1, elsewhere: "semester" },
  { status: Finalized, grade: 5, recommended: 1, outstanding: 0, elsewhere: "semester" },
];
const titleOf = (position: number) => `Lists ${run} #${position}`;

type Role = "Admin" | "Lecturer" | "SCC" | "HoP";
const tokens = new Map<Role, string>();
const userIds: number[] = [];
let categoryId = 0;
let otherCategoryId = 0;
let majorId = 0;
let otherMajorId = 0;
let technologyId = 0;

interface Page {
  items: { id: number; lecturer_id: string; lecturer_name?: string | null; projectDetail: Record<string, unknown>; projectTechnologies: unknown[] }[];
  total: number;
  page: number;
  pageSize: number;
  [count: `count ${string}`]: number;
}

const signIn = async (role: Role) => {
  const user = await prisma.user.create({ data: {
    email: `${role.toLowerCase()}-${run}@lists.example.test`, name: `${role} ${run}`, role, user_type: "staff",
    lecturer_code: role === "Lecturer" ? lecturerCode : `L${role}-${run}`,
    ...(role === "HoP" ? { hopMajors: { create: { major_id: majorId } } } : {}),
  } });
  userIds.push(user.id);
  tokens.set(role, createLocalToken(user).token);
};

const read = async (list: List, query: object = {}): Promise<Page> => {
  const get = request(app).get(`/api/project/${list.path}`).query({ ...list.query(), ...query });
  const response = await (list.role ? get.set("Authorization", `Bearer ${tokens.get(list.role)}`) : get);
  assert.equal(response.status, 200, `${list.name}: ${JSON.stringify(response.body)}`);
  return response.body.data;
};

interface List { name: string; path: string; role?: Role; query: () => Record<string, unknown>; expected: number[] }
const inSemester = () => ({ semester_id: semesterId });
const inMajor = () => ({ semester_id: semesterId, major_id: majorId });
// Best grade first in every graded list, and among equals the newest first.
const lists: List[] = [
  { name: "Explore", path: "all", query: () => ({ search: `Lists ${run}` }), expected: [13, 12, 18, 15, 11, 9, 7, 17, 14, 8, 10, 6, 4, 16, 5, 3] },
  { name: "Explore, one category", path: "all", query: () => ({ categoryFilter: otherCategoryId }), expected: [15, 5, 3] },
  { name: "Explore, one major", path: "all", query: () => ({ majorFilter: otherMajorId }), expected: [15, 14] },
  { name: "Explore, one category in one major", path: "all", query: () => ({ categoryFilter: otherCategoryId, majorFilter: majorId }), expected: [5, 3] },
  { name: "admin, submitted", path: "admin/dashboard", role: "Admin", query: () => ({ ...inSemester(), list: "submitted" }), expected: [2, 1, 0] },
  { name: "admin, graded", path: "admin/dashboard", role: "Admin", query: () => ({ ...inSemester(), list: "graded" }), expected: [6, 4, 5, 3] },
  { name: "admin, reviewed", path: "admin/dashboard", role: "Admin", query: () => ({ ...inSemester(), list: "reviewed" }), expected: [9, 7, 14, 10, 8] },
  { name: "admin, outstanding", path: "admin/dashboard", role: "Admin", query: () => ({ ...inSemester(), list: "outstanding" }), expected: [15, 13, 12, 11] },
  { name: "SCC, reviewed", path: "scc/dashboard", role: "SCC", query: () => ({ ...inSemester(), list: "reviewed" }), expected: [15, 13, 12, 11, 9, 7, 14, 10, 8] },
  { name: "SCC, reviewed in one major", path: "scc/dashboard", role: "SCC", query: () => ({ ...inMajor(), list: "reviewed" }), expected: [13, 12, 11, 9, 7, 10, 8] },
  { name: "SCC, not reviewed", path: "scc/dashboard", role: "SCC", query: () => ({ ...inSemester(), list: "not reviewed" }), expected: [6, 4, 5] },
  { name: "HoP, reviewed", path: "hop/dashboard", role: "HoP", query: () => ({ ...inMajor(), list: "reviewed" }), expected: [13, 12, 11] },
  { name: "HoP, not reviewed", path: "hop/dashboard", role: "HoP", query: () => ({ ...inMajor(), list: "not reviewed" }), expected: [9, 7, 8] },
  { name: "lecturer history", path: "lecturer/all-reviewed", role: "Lecturer", query: () => ({ ...inSemester(), lecturer_id: lecturerCode }), expected: [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4] },
];

before(async () => {
  if (!databaseUrl) return;
  await ensureProjectStatuses(prisma);
  categoryId = (await prisma.category.create({ data: { name: `category-${run}` } })).id;
  otherCategoryId = (await prisma.category.create({ data: { name: `other-category-${run}` } })).id;
  majorId = (await prisma.major.create({ data: { name: `major-${run}` } })).id;
  otherMajorId = (await prisma.major.create({ data: { name: `other-major-${run}` } })).id;
  technologyId = (await prisma.technology.create({ data: { name: `technology-${run}` } })).id;
  for (const role of ["Admin", "Lecturer", "SCC", "HoP"] as const) await signIn(role);
  // The course was renamed after its first class.
  for (const [name, className] of [["Computing", "L01"], ["Computing (renamed)", "L02"]] as const) {
    await prisma.classTransaction.create({ data: {
      semester_id: semesterId, course_code: courseId, course_name: name, location: "Test",
      lecturer_code: lecturerCode, lecturer_name: "Lecturer", class: className,
    } });
  }
  // One after the other, so a later project has a higher id.
  for (const [position, { status, grade, recommended, outstanding, elsewhere, otherCategory }] of specs.entries()) {
    const nim = `LN-${run}-${position}`;
    await prisma.project.create({ data: {
      lecturer_id: lecturerCode, student_leader_id: nim, is_disable: 0,
      projectDetail: { create: {
        title: titleOf(position), semester_id: elsewhere === "semester" ? otherSemesterId : semesterId,
        course_id: courseId, class: "L01", group: position + 1,
        status_id: status, category_id: otherCategory ? otherCategoryId : categoryId, major_id: elsewhere === "major" ? otherMajorId : majorId,
        github_link: "", project_link: "", documentation: "", description: "", thumbnail: "",
      } },
      projectGroups: { create: { student_id: nim, student_name: nim, student_binusian_id: nim } },
      galleries: { create: { image: "" } },
      projectTechnologies: { create: { technology_id: technologyId } },
      ...(grade ? { assessment: { create: { grade, reason: "fixture" } } } : {}),
      ...(recommended === undefined ? {} : { reviewedProject: { create: { is_recommended: recommended, feedback: "" } } }),
      ...(outstanding === undefined ? {} : { outstandingProject: { create: { is_outstanding: outstanding, feedback: "" } } }),
    } });
  }
});

after(async () => {
  if (databaseUrl) {
    await deleteProjectsInSemester(prisma, semesterId);
    await deleteProjectsInSemester(prisma, otherSemesterId);
    await prisma.classTransaction.deleteMany({ where: { semester_id: semesterId } });
    await prisma.hoPMajor.deleteMany({ where: { major_id: majorId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.major.deleteMany({ where: { id: { in: [majorId, otherMajorId] } } });
    await prisma.category.deleteMany({ where: { id: { in: [categoryId, otherCategoryId] } } });
    await prisma.technology.deleteMany({ where: { id: technologyId } });
  }
  await prisma.$disconnect();
});

describe("paged project lists against MySQL", {
  skip: databaseUrl ? false : "set TEST_DATABASE_URL to a migrated test database",
}, () => {
  for (const list of lists) {
    it(`${list.name}: every project is on exactly one page, in the list's order`, async () => {
      for (const pageSize of [1, 2, 50]) {
        const titles: unknown[] = [];
        const pages = Math.ceil(list.expected.length / pageSize);
        for (let page = 1; page <= pages; page++) {
          const answer = await read(list, { page, pageSize });
          assert.deepEqual([answer.total, answer.page, answer.pageSize], [list.expected.length, page, pageSize]);
          assert.equal(answer.items.length, page < pages ? pageSize : list.expected.length - (pages - 1) * pageSize);
          titles.push(...answer.items.map((project) => project.projectDetail.title));
        }
        assert.deepEqual(titles, list.expected.map(titleOf), `pages of ${pageSize}`);

        const pastTheEnd = await read(list, { page: pages + 1, pageSize });
        assert.deepEqual([pastTheEnd.items, pastTheEnd.total], [[], list.expected.length]);
      }
    });

    it(`${list.name}: a longer page takes no more queries`, async () => {
      const statements = async (pageSize: number) => {
        const questions = async () => {
          const [row] = await prisma.$queryRaw<{ Value: string }[]>`SHOW SESSION STATUS LIKE 'Questions'`;
          return Number(row!.Value);
        };
        const start = await questions();
        const { items } = await read(list, { pageSize });
        assert.equal(items.length, Math.min(pageSize, list.expected.length));
        return await questions() - start;
      };
      assert.equal(await statements(50), await statements(1));
    });
  }

  it("counts every project in each of a dashboard's lists, not just the page it sends", async () => {
    const [admin, scc, hop] = ["admin, graded", "SCC, reviewed", "HoP, reviewed"].map((name) => lists.find((list) => list.name === name)!);
    const counts = (page: Page) => Object.fromEntries(Object.entries(page).filter(([key]) => key.startsWith("count ")));
    assert.deepEqual(counts(await read(admin!, { pageSize: 1 })),
      { "count submitted": 3, "count graded": 4, "count reviewed": 5, "count outstanding": 4 });
    assert.deepEqual(counts(await read(scc!, { pageSize: 1 })), { "count reviewed": 9, "count not reviewed": 3 });
    assert.deepEqual(counts(await read(hop!, { pageSize: 1 })), { "count reviewed": 3, "count not reviewed": 3 });
    // The filters apply to the counts too.
    assert.deepEqual(counts(await read(scc!, { pageSize: 1, search: titleOf(13) })), { "count reviewed": 1, "count not reviewed": 0 });
  });

  it("names the technologies, and for reviewers the lecturer, major, category and course", async () => {
    for (const list of lists) {
      for (const project of (await read(list)).items) {
        assert.deepEqual(project.projectTechnologies, [{ technology_id: technologyId, technology_name: `technology-${run}` }], list.name);
      }
    }
    for (const list of lists.filter(({ role }) => role === "SCC" || role === "HoP")) {
      for (const { lecturer_name, projectDetail } of (await read(list)).items) {
        const { major_name, category_name, course_name } = projectDetail;
        assert.deepEqual({ lecturer_name, major_name, category_name, course_name }, {
          lecturer_name: `Lecturer ${run}`,
          category_name: projectDetail.category_id === categoryId ? `category-${run}` : `other-category-${run}`,
          major_name: projectDetail.major_id === majorId ? `major-${run}` : `other-major-${run}`,
          course_name: "Computing", // the name of the course's first class
        }, list.name);
        assert.ok(!("major" in projectDetail) && !("category" in projectDetail), "sends the names, not the rows they come from");
      }
    }
  });

  it("finds the names whatever case the project spells the codes in, and sends null for an unknown code", async () => {
    const details = await prisma.projectDetail.findMany({
      where: { semester_id: semesterId, title: { in: [titleOf(12), titleOf(11)] } }, orderBy: { id: "desc" },
    });
    const [other, unknown] = details as [(typeof details)[number], (typeof details)[number]];
    try {
      await prisma.project.update({ where: { id: other.project_id }, data: { lecturer_id: lecturerCode.toLowerCase() } });
      await prisma.projectDetail.update({ where: { id: other.id }, data: { course_id: courseId.toLowerCase() } });
      await prisma.project.update({ where: { id: unknown.project_id }, data: { lecturer_id: `gone-${run}` } });
      await prisma.projectDetail.update({ where: { id: unknown.id }, data: { course_id: `gone-${run}` } });

      const { items } = await read(lists.find(({ name }) => name === "HoP, reviewed")!);
      assert.deepEqual(items.map(({ lecturer_name, projectDetail }) => [projectDetail.title, lecturer_name, projectDetail.course_name]), [
        [titleOf(13), `Lecturer ${run}`, "Computing"],
        [titleOf(12), `Lecturer ${run}`, "Computing"],
        [titleOf(11), null, null],
      ]);
    } finally {
      for (const { id, project_id } of details) {
        await prisma.project.update({ where: { id: project_id }, data: { lecturer_id: lecturerCode } });
        await prisma.projectDetail.update({ where: { id }, data: { course_id: courseId } });
      }
    }
  });

  it("has an index for every lookup by class and by major and status (AR-15)", async () => {
    const indexes = await prisma.$queryRaw<{ name: string; columns_in_order: string }[]>`
      SELECT TABLE_NAME AS name, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns_in_order
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() GROUP BY TABLE_NAME, INDEX_NAME`;
    // A longer index serves a lookup by its first columns just as well.
    for (const [table, columns] of [
      ["project_detail", "semester_id,course_id,class"],
      ["project_detail", "semester_id,major_id,status_id"],
      ["temporary_group", "semester_id,course_id,class"],
    ] as const) {
      assert.ok(indexes.some(({ name, columns_in_order }) => name === table && `${columns_in_order},`.startsWith(`${columns},`)),
        `no index on ${table} starts with ${columns}`);
    }
  });
});
