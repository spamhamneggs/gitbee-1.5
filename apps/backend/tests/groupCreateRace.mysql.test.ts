// Concurrent group creation against real MySQL (AR-06): a student ends up in
// one group, and concurrent groups get different numbers.
// Skipped unless TEST_DATABASE_URL points at a migrated test database.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import express from "express";
import request from "supertest";
import { errorHandler } from "../api/middlewares/errorMiddleware.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = databaseUrl ?? "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET ??= "group-create-race-test-secret";

const { prisma } = await import("../api/prisma/client.js");
const { Prisma } = await import("../api/prisma/generated/prisma/client.js");
const { default: groupRoutes } = await import("../api/routes/group/groupRoutes.js");
const { createToken } = await import("../api/utils/auth/auth.js");

const app = express();
app.use(express.json());
app.use("/api/group", groupRoutes);
app.use(errorHandler);

const TRIALS = 8;
const suffix = randomBytes(5).toString("hex");
const semesterId = `sem-${suffix}`;
const courseId = `COMP-${suffix}`;
const nim = (tag: string) => `${tag}-${suffix}`;
const token = createToken(
  nim("CALLER"), "BN-TEST", "Race Test Student", `caller-${suffix}@group-race.example.test`,
  ["Student"], "", "", "Student", undefined, 0, true,
).token;

const createGroup = (classId: string, studentIds: string[]) => request(app)
  .post("/api/group/student/insert")
  .set("Authorization", `Bearer ${token}`)
  .send({ semester_id: semesterId, course_id: courseId, class: classId, student_ids: studentIds });

const enrol = (classId: string, studentIds: string[]) => prisma.studentListTransaction.createMany({
  data: studentIds.map((student_id) => ({
    semester_id: semesterId, student_id, student_name: student_id, course_code: courseId, class: classId,
  })),
});

const rowsIn = (classId: string) => prisma.temporaryGroup.findMany({
  where: { semester_id: semesterId, course_id: courseId, class: classId },
});

before(async () => {
  if (!databaseUrl) return;
  await enrol("SHARED", [nim("S"), nim("X"), nim("Y")]);
});

after(async () => {
  if (databaseUrl) {
    await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId } });
    await prisma.studentListTransaction.deleteMany({ where: { semester_id: semesterId } });
  }
  await prisma.$disconnect();
});

describe("concurrent group creation against MySQL", {
  skip: databaseUrl ? false : "set TEST_DATABASE_URL to a migrated test database",
}, () => {
  it("puts a student shared by two simultaneous requests in exactly one group", async () => {
    for (let trial = 0; trial < TRIALS; trial++) {
      await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId, class: "SHARED" } });
      const responses = await Promise.all([
        createGroup("SHARED", [nim("S"), nim("X")]),
        createGroup("SHARED", [nim("S"), nim("Y")]),
      ]);
      assert.deepEqual(responses.map((response) => response.status).sort(), [200, 400],
        `trial ${trial}: ${JSON.stringify(responses.map((response) => response.body))}`);
      const loser = responses.find((response) => response.status === 400)!;
      assert.equal(loser.body.errors, "One Of The Group Members Has Already Created A Group");
      const rows = await rowsIn("SHARED");
      assert.equal(rows.filter((row) => row.student_id === nim("S")).length, 1, `trial ${trial}`);
      // The losing request saved nothing, not even its other member.
      assert.equal(rows.length, 2, `trial ${trial}: ${JSON.stringify(rows)}`);
      assert.equal(new Set(rows.map((row) => row.group)).size, 1, `trial ${trial}`);
    }
  });

  it("gives simultaneous groups with different members different numbers", async () => {
    for (let trial = 0; trial < TRIALS; trial++) {
      const classId = `D${trial}`;
      const students = [nim(`D${trial}A`), nim(`D${trial}B`), nim(`D${trial}C`)];
      await enrol(classId, students);
      const responses = await Promise.all(students.map((studentId) => createGroup(classId, [studentId])));
      for (const response of responses) {
        assert.equal(response.status, 200, `trial ${trial}: ${JSON.stringify(response.body)}`);
      }
      const numbers = (await rowsIn(classId)).map((row) => row.group).sort((a, b) => a - b);
      assert.deepEqual(numbers, [1, 2, 3], `trial ${trial}`);
    }
  });

  it("numbers a new group one past the highest, without refilling a deleted group's number", async () => {
    const students = [nim("N1"), nim("N2"), nim("N3")];
    await enrol("NUMBERS", students);
    for (const studentId of students.slice(0, 2)) {
      assert.equal((await createGroup("NUMBERS", [studentId])).status, 200);
    }
    // Group 1 leaves, so the class has only group 2.
    await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId, class: "NUMBERS", group: 1 } });
    const response = await createGroup("NUMBERS", [students[2]!]);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data[0].group, 3);
  });

  it("refuses a second row for a student in the same class at the database level", async () => {
    const row = {
      semester_id: semesterId, course_id: courseId, class: "UNIQUE",
      student_id: nim("U"), student_name: "U", student_binusian_id: "U",
    };
    await prisma.temporaryGroup.create({ data: { ...row, group: 1 } });
    // The key uses the column collation, so case and trailing spaces don't make a new student.
    await assert.rejects(
      prisma.temporaryGroup.create({ data: { ...row, group: 2, student_id: `${nim("U").toUpperCase()} ` } }),
      (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002",
    );
    // The same student can still wait in a group for another class.
    await prisma.temporaryGroup.create({ data: { ...row, class: "UNIQUE2", group: 1 } });
  });
});
