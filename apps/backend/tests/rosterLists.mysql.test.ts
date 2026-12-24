// The admin's paged lists of classes, enrolments and staff against a real
// database (GB-11), and the choices the roster removal dialogs offer.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

const databaseUrl = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = databaseUrl ?? "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "roster-lists-test-secret";
process.env.COOKIE_NAME = "roster_lists_test";
const { prisma } = await import("../api/prisma/client.js");
const { default: routes } = await import("../api/routes/Routes.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");

const app = express();
app.use(cookieParser());
app.use("/api", routes);

const run = randomBytes(5).toString("hex");
const batch = `batch-${run}`;
const semesters = [`roster-a-${run}`, `roster-b-${run}`];
const staff = { SCC: 1, HoP: 2, Lecturer: 5, Admin: 1 } as const;
const classNames = ["L01", "L02", "L03", "L04", "L05"];
let token = "";
let majorId = 0;

const read = async (path: string, query: object = {}) => {
  const response = await request(app).get(`/api/user/admin/${path}`).query(query).set("Authorization", `Bearer ${token}`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data;
};

before(async () => {
  if (!databaseUrl) return;
  majorId = (await prisma.major.create({ data: { name: `major-${run}` } })).id;
  for (const [role, count] of Object.entries(staff)) {
    for (let index = 1; index <= count; index++) {
      const user = await prisma.user.create({ data: {
        email: `${role.toLowerCase()}-${index}-${run}@roster.example.test`, name: `${role} ${index}`, role, user_type: "staff",
        lecturer_code: `R${role}${index}-${run}`,
        ...(role === "HoP" ? { hopMajors: { create: { major_id: majorId } } } : {}),
      } });
      if (role === "Admin") token = createLocalToken(user).token;
    }
  }
  // One after the other, so a later row has a higher id. The last ones have no batch.
  for (const [index, name] of classNames.entries()) {
    const shared = { semester_id: semesters[index % 2]!, course_code: `RC-${run}`, class: name, import_batch_id: index < 3 ? batch : null };
    await prisma.classTransaction.create({ data: {
      ...shared, course_name: "Rosters", location: "Test", lecturer_code: `RLecturer1-${run}`, lecturer_name: "Lecturer 1",
    } });
    await prisma.studentListTransaction.create({ data: { ...shared, student_id: `RS${index}-${run}`, student_name: `Student ${index}` } });
  }
});

after(async () => {
  if (databaseUrl) {
    await prisma.classTransaction.deleteMany({ where: { semester_id: { in: semesters } } });
    await prisma.studentListTransaction.deleteMany({ where: { semester_id: { in: semesters } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `-${run}@roster.example.test` } } });
    await prisma.major.deleteMany({ where: { id: majorId } });
  }
  await prisma.$disconnect();
});

describe("paged roster and staff lists against MySQL", {
  skip: databaseUrl ? false : "set TEST_DATABASE_URL to a migrated test database",
}, () => {
  for (const path of ["get-transaction", "get-student"]) {
    it(`${path} pages through the matching rows, newest first`, async () => {
      const search = `RC-${run}`;
      const newestFirst = [...classNames].reverse();
      for (const pageSize of [1, 2, 200]) {
        const seen: string[] = [];
        const pages = Math.ceil(classNames.length / pageSize);
        for (let page = 1; page <= pages; page++) {
          const answer = await read(path, { search, page, pageSize });
          assert.deepEqual([answer.total, answer.page, answer.pageSize], [5, page, pageSize]);
          seen.push(...answer.items.map((row: { class: string }) => row.class));
        }
        assert.deepEqual(seen, newestFirst, `pages of ${pageSize}`);
        assert.deepEqual((await read(path, { search, page: pages + 1, pageSize })).items, []);
      }
      assert.equal((await read(path, { search: batch })).total, 3, "the total follows the search");
      assert.deepEqual(await read(path, { search: `missing-${run}` }), { items: [], total: 0, page: 1, pageSize: 50 });
    });
  }

  for (const path of ["class-transaction-scopes", "student-enrolment-scopes"]) {
    it(`${path} offers every semester and import batch once, whichever page is open`, async () => {
      const { semesterIds, importBatchIds } = await read(path);
      for (const semester of semesters) assert.equal(semesterIds.filter((id: string) => id === semester).length, 1, semester);
      assert.equal(importBatchIds.filter((id: string) => id === batch).length, 1);
      assert.ok([...semesterIds, ...importBatchIds].every((id) => typeof id === "string" && id !== ""), "rows without a batch add nothing");
    });
  }

  it("get-user pages through each role, and says how many there are", async () => {
    const search = `-${run}@roster.example.test`;
    const names = (rows: { name: string }[] | null) => rows?.map((user) => user.name) ?? null;

    const all = await read("get-user", { search });
    assert.deepEqual([names(all.scc), names(all.hop), names(all.admin)], [["SCC 1"], ["HoP 2", "HoP 1"], ["Admin 1"]]);
    assert.deepEqual(names(all.lecturer), ["Lecturer 5", "Lecturer 4", "Lecturer 3", "Lecturer 2", "Lecturer 1"]);
    assert.deepEqual(all.hop[0].hop_major, [{ id: majorId, name: `major-${run}` }]);
    assert.deepEqual([all.total, all.page, all.pageSize], [{ scc: 1, hop: 2, lecturer: 5, admin: 1 }, 1, 200]);

    const second = await read("get-user", { search, page: 2, pageSize: 2 });
    assert.deepEqual([names(second.scc), names(second.hop), names(second.lecturer), names(second.admin)], [[], [], ["Lecturer 3", "Lecturer 2"], []]);
    assert.deepEqual(second.total, all.total);

    const lecturers = await read("get-user", { search, roleFilter: "Lecturer", pageSize: 1 });
    assert.deepEqual([lecturers.scc, lecturers.hop, names(lecturers.lecturer), lecturers.admin], [null, null, ["Lecturer 5"], null]);
    assert.deepEqual(lecturers.total, { scc: null, hop: null, lecturer: 5, admin: null });
  });
});
