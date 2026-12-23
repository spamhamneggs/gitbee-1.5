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
const { createLocalToken } = await import("../api/utils/auth/auth.js");

const app = express();
app.use(express.json());
app.use("/api/group", groupRoutes);
app.use(errorHandler);

const TRIALS = 8;
const suffix = randomBytes(5).toString("hex");
const semesterId = `sem-${suffix}`;
const courseId = `COMP-${suffix}`;
const nim = (tag: string) => `${tag}-${suffix}`;
// A group request has to come from one of its members, so every enrolled
// student signs in. A session needs a real user row, so this happens when a
// test enrols its students, before it fires the requests together. Deleted by
// id afterwards.
const tokens = new Map<string, string>();
const userIds: number[] = [];

/** Sends the request as `requester`, by default the first student listed. */
const createGroup = (classId: string, studentIds: string[], requester = studentIds[0]!) => {
  const token = tokens.get(requester);
  if (!token) throw new Error(`${requester} isn't signed in`);
  return request(app)
    .post("/api/group/student/insert")
    .set("Authorization", `Bearer ${token}`)
    .send({ semester_id: semesterId, course_id: courseId, class: classId, student_ids: studentIds });
};

const enrol = async (classId: string, studentIds: string[]) => {
  await prisma.studentListTransaction.createMany({
    data: studentIds.map((student_id) => ({
      semester_id: semesterId, student_id, student_name: student_id, course_code: courseId, class: classId,
    })),
  });
  for (const student_id of studentIds) {
    if (tokens.has(student_id)) continue;
    const user = await prisma.user.create({ data: {
      email: `${student_id.toLowerCase()}@group-race.example.test`, name: "Race Test Student",
      role: "Student", user_type: "student", student_id,
    } });
    userIds.push(user.id);
    tokens.set(student_id, createLocalToken(user).token);
  }
};

const rowsIn = (classId: string) => prisma.temporaryGroup.findMany({
  where: { semester_id: semesterId, course_id: courseId, class: classId },
});

/**
 * Stands in for a stalled transaction: another connection holds the class's
 * counter row for `ms`. `locked` resolves once the row is held, and `released`
 * once it's let go and that connection is closed.
 */
const holdCounterRow = async (classId: string, ms: number) => {
  const { PrismaMariaDb } = await import("@prisma/adapter-mariadb");
  const { PrismaClient } = await import("../api/prisma/generated/prisma/client.js");
  const holder = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl!) });
  let lockTaken!: () => void;
  const locked = new Promise<void>((resolve) => { lockTaken = resolve; });
  const released = holder.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT last_group FROM class_group_counter
      WHERE semester_id = ${semesterId} AND course_id = ${courseId} AND class = ${classId} FOR UPDATE`;
    lockTaken();
    await new Promise((resolve) => setTimeout(resolve, ms));
  }, { timeout: ms + 10_000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    .finally(() => holder.$disconnect());
  return { locked, released };
};

before(async () => {
  if (!databaseUrl) return;
  await enrol("SHARED", [nim("S"), nim("X"), nim("Y")]);
});

after(async () => {
  if (databaseUrl) {
    await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId } });
    await prisma.classGroupCounter.deleteMany({ where: { semester_id: semesterId } });
    await prisma.studentListTransaction.deleteMany({ where: { semester_id: semesterId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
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

  it("creates every group in a burst of simultaneous requests in one class", async () => {
    const BURST = 20;
    const students = Array.from({ length: BURST }, (_, i) => nim(`B${i}`));
    await enrol("BURST", students);
    const responses = await Promise.all(students.map((studentId) => createGroup("BURST", [studentId])));
    const statuses = responses.map((response) => response.status);
    assert.deepEqual(statuses, students.map(() => 200), JSON.stringify(responses.map((response) => response.body)));
    const numbers = (await rowsIn("BURST")).map((row) => row.group).sort((a, b) => a - b);
    assert.deepEqual(numbers, students.map((_, i) => i + 1));
  });

  it("creates every group when several classes form groups at once", async () => {
    const classes = Array.from({ length: 8 }, (_, i) => `M${i}`);
    const studentsOf = (classId: string) => [0, 1, 2].map((i) => nim(`${classId}S${i}`));
    for (const classId of classes) await enrol(classId, studentsOf(classId));
    const responses = await Promise.all(classes.flatMap((classId) =>
      studentsOf(classId).map((studentId) => createGroup(classId, [studentId]))));
    assert.deepEqual(responses.map((response) => response.status), responses.map(() => 200),
      JSON.stringify(responses.map((response) => response.body)));
    for (const classId of classes) {
      const numbers = (await rowsIn(classId)).map((row) => row.group).sort((a, b) => a - b);
      assert.deepEqual(numbers, [1, 2, 3], classId);
    }
  });

  it("never reuses a deleted group's number, even the highest", async () => {
    const students = [nim("N1"), nim("N2"), nim("N3"), nim("N4")];
    await enrol("NUMBERS", students);
    for (const studentId of students.slice(0, 2)) {
      assert.equal((await createGroup("NUMBERS", [studentId])).status, 200);
    }
    // Group 1 leaves: the next group is past the highest, not in the gap.
    await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId, class: "NUMBERS", group: 1 } });
    const third = await createGroup("NUMBERS", [students[2]!]);
    assert.equal(third.status, 200, JSON.stringify(third.body));
    assert.equal(third.body.data[0].group, 3);
    // Group 3, now the highest, leaves. A lecturer's stale page still showing
    // "group 3" must not match the next group.
    await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId, class: "NUMBERS", group: 3 } });
    const fourth = await createGroup("NUMBERS", [students[3]!]);
    assert.equal(fourth.status, 200, JSON.stringify(fourth.body));
    assert.equal(fourth.body.data[0].group, 4);
  });

  it("numbers past groups saved before the class had a counter", async () => {
    const students = [nim("L1"), nim("L2")];
    await enrol("LEGACY", students);
    await prisma.temporaryGroup.create({ data: {
      semester_id: semesterId, course_id: courseId, class: "LEGACY", group: 7,
      student_id: students[0]!, student_name: "L1", student_binusian_id: "L1",
    } });
    const response = await createGroup("LEGACY", [students[1]!]);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data[0].group, 8);
  });

  it("rejects a class name longer than its column with 400 and leaves no counter row", async () => {
    // The roster allows 50 characters; temporary_group and the counter allow 20.
    const longClass = `LONG-${"X".repeat(20)}`;
    await enrol(longClass, [nim("LONG")]);
    const response = await createGroup(longClass, [nim("LONG")]);
    assert.equal(response.status, 400, JSON.stringify(response.body));
    assert.equal(await prisma.classGroupCounter.count({
      where: { semester_id: semesterId, class: { startsWith: "LONG-" } },
    }), 0);
    assert.equal(await prisma.temporaryGroup.count({ where: { semester_id: semesterId, student_id: nim("LONG") } }), 0);
  });

  it("fails the counter insert on a too-long value instead of saving a truncated row", async () => {
    // The handler's limit normally stops this; the insert must not hide it either.
    const { default: GroupService } = await import("../api/services/group/groupService.js");
    const { default: StudentService } = await import("../api/services/student/studentService.js");
    const longClass = `RAW-${"Y".repeat(20)}`;
    const original = StudentService.resolveClassMembers;
    StudentService.resolveClassMembers = async () => ({
      members: [{ student_id: nim("RAW"), student_name: "RAW", student_binusian_id: "RAW" }], notEnrolled: [],
      rosterClass: undefined,
    });
    try {
      await assert.rejects(GroupService.createGroup(
        { semester_id: semesterId, course_id: courseId, class: longClass }, [nim("RAW")], nim("RAW"),
      ));
    } finally {
      StudentService.resolveClassMembers = original;
    }
    assert.equal(await prisma.classGroupCounter.count({
      where: { semester_id: semesterId, class: { startsWith: "RAW-" } },
    }), 0);
  });

  it("saves the request's spelling of a class whose roster spelling is too long for the column", async () => {
    // MariaDB ignores combining accents when it compares, so this 22-character
    // roster spelling is the class the requests call ACCT. The group and counter
    // columns hold 20 characters, so saving the roster's spelling would fail.
    const students = [nim("AC1"), nim("AC2")];
    await enrol(`A${"\u0301".repeat(18)}CCT`, students);
    const first = await createGroup("ACCT", [students[0]!]);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    // Another spelling still finds the class's counter row, and keeps its own.
    const second = await createGroup("acct", [students[1]!]);
    assert.equal(second.status, 200, JSON.stringify(second.body));

    const rows = (await rowsIn("ACCT")).sort((a, b) => a.group - b.group);
    assert.deepEqual(rows.map((row) => [row.class, row.group]), [["ACCT", 1], ["acct", 2]]);
    const counters = await prisma.classGroupCounter.findMany({ where: { semester_id: semesterId, class: "ACCT" } });
    assert.deepEqual(counters.map((row) => [row.class, row.last_group]), [["ACCT", 2]]);
  });

  it("answers 409, not 500, while a class is stalled, and doesn't block other classes", async () => {
    // Stand in for a stalled transaction: another connection holds the
    // class's counter row for longer than the 10 s a request waits its turn.
    const HOLD_MS = 11_500;
    const stalled = Array.from({ length: 30 }, (_, i) => nim(`ST${i}`));
    const others = Array.from({ length: 5 }, (_, i) => nim(`OT${i}`));
    await enrol("STALL", stalled);
    await enrol("OTHER", others);
    // Create both classes' counter rows first.
    assert.equal((await createGroup("STALL", [stalled[0]!])).status, 200);
    assert.equal((await createGroup("OTHER", [others[0]!])).status, 200);

    const { locked, released } = await holdCounterRow("STALL", HOLD_MS);
    try {
      await locked;
      const started = Date.now();
      const stalledResponses = Promise.all(stalled.slice(1).map((studentId) => createGroup("STALL", [studentId])));
      await new Promise((resolve) => setTimeout(resolve, 500));
      const otherResponses = await Promise.all(others.slice(1).map((studentId) => createGroup("OTHER", [studentId])));
      // Other classes go ahead while STALL is held.
      assert.deepEqual(otherResponses.map((response) => response.status), [200, 200, 200, 200],
        JSON.stringify(otherResponses.map((response) => response.body)));
      assert.ok(Date.now() - started < HOLD_MS, "other classes waited for the stalled one");
      const statuses = (await stalledResponses).map((response) => response.status);
      assert.ok(statuses.every((status) => status === 200 || status === 409), JSON.stringify(statuses));
      assert.ok(statuses.includes(409));
    } finally {
      await released;
    }
    // Whatever got through kept one row per student and unique numbers.
    const rows = await rowsIn("STALL");
    assert.equal(new Set(rows.map((row) => row.student_id)).size, rows.length);
    assert.equal(new Set(rows.map((row) => row.group)).size, rows.length);
  });

  it("queues every spelling of a stalled class together, so it can't take the whole pool", async () => {
    // The database matches class names ignoring case, accents and character
    // width, so each of these is the class the roster calls VARY. They differ
    // even ignoring case, and there are more of them than pool connections.
    const spellings = ["VARY", "VÀRY", "VÁRY", "VÂRY", "VÃRY", "VÄRY", "VÅRY", "VĀRY", "VĂRY", "VĄRY", "VǍRY", "VＡRY", "ＶARY"];
    const students = spellings.map((_, i) => nim(`VS${i}`));
    await enrol("VARY", students);
    // Create the class's counter row first.
    assert.equal((await createGroup("VARY", [students[0]!])).status, 200);

    const HOLD_MS = 4_000;
    const { locked, released } = await holdCounterRow("VARY", HOLD_MS);
    try {
      await locked;
      const responses = Promise.all(spellings.slice(1).map((spelling, i) => createGroup(spelling, [students[i + 1]!])));
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      // One request waits on the row, holding a connection, and the rest wait
      // their turn without one, so other requests still get connections. With
      // one queue per spelling, every connection in the pool would be waiting.
      const started = Date.now();
      await prisma.$queryRaw`SELECT 1`;
      const waited = Date.now() - started;
      assert.ok(waited < 1_500, `an unrelated query waited ${waited} ms for a connection`);
      const replies = await responses;
      assert.deepEqual(replies.map((response) => response.status), spellings.slice(1).map(() => 200),
        JSON.stringify(replies.map((response) => response.body)));
    } finally {
      await released;
    }
    // Every group is saved as the roster spells the class, with its own number.
    const rows = await rowsIn("VARY");
    assert.equal(rows.length, spellings.length);
    assert.deepEqual([...new Set(rows.map((row) => row.class))], ["VARY"]);
    assert.equal(new Set(rows.map((row) => row.group)).size, rows.length);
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
