// Group creation reads students from the user table and roster.
// Skipped unless TEST_DATABASE_URL points at a migrated test database.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import express from "express";
import request from "supertest";
import { errorHandler } from "../api/middlewares/errorMiddleware.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = databaseUrl ?? "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET ??= "group-member-lookup-test-secret";
const { prisma } = await import("../api/prisma/client.js");
const { default: groupRoutes } = await import("../api/routes/group/groupRoutes.js");
const { default: classRoutes } = await import("../api/routes/class/classRoutes.js");
const { createToken } = await import("../api/utils/auth/auth.js");

const app = express();
app.use(express.json());
app.use("/api/group", groupRoutes);
app.use("/api/class", classRoutes);
app.use(errorHandler);

const suffix = randomBytes(5).toString("hex");
const semesterId = `sem-${suffix}`;
const courseId = `COMP-${suffix}`;
const className = "LA01";
const nim = (tag: string) => `${tag}-${suffix}`;
const emailDomain = `group-lookup-${suffix}.example.test`;
const microsoftTenantId = "11111111-2222-4333-8444-555555555555";
const studentUsers = new Map<string, { id: number; email: string }>();
const studentEmail = (tag: string) => `${tag.toLowerCase()}-${suffix}@${emailDomain}`;
const tokenFor = (tag: string) => {
  const student = studentUsers.get(tag);
  if (!student) throw new Error(`Missing seeded test student ${tag}`);
  return createToken(
    nim(tag), "BN-TEST", "Group Test Student", student.email,
    ["Student"], "", "Student", student.id, 0,
    microsoftTenantId, `test-microsoft-subject-${tag}`,
  ).token;
};
let sessionToken = "";
// Students with a session. A group has to include the student who creates it,
// so tests about other members add one of the REQ students to the group.
const signedInTags = ["CALLER", "DELETE-A", "DELETE-B", "OUTSIDER", "REQ-NAMES", "REQ-BLANK", "REQ-SPACE", "REQ-REPLY"];

/** Creates the group as the seeded student `as` (a tag), CALLER by default. */
const createGroup = (studentIds: string[], as = "CALLER") => request(app)
  .post("/api/group/student/insert")
  .set("Authorization", `Bearer ${tokenFor(as)}`)
  .send({ semester_id: semesterId, course_id: courseId, class: className, student_ids: studentIds });
const savedMembers = (studentIds: string[]) => prisma.temporaryGroup.findMany({
  where: { semester_id: semesterId, student_id: { in: studentIds } },
  orderBy: { student_id: "asc" },
});

before(async () => {
  if (!databaseUrl) return;
  await prisma.user.createMany({ data: [
    { email: `ayu@${emailDomain}`, name: "Ayu User", role: "Student", user_type: "student", student_id: nim("A"), binusian_id: `BN-${suffix}` },
    { email: `budi@${emailDomain}`, name: "Budi User", role: "Student", user_type: "student", student_id: nim("B"), binusian_id: null },
    { email: `indah@${emailDomain}`, name: "Indah User", role: "Student", user_type: "student", student_id: nim("I"), binusian_id: `BNI-${suffix}` },
    ...signedInTags.map((tag) => ({
      email: studentEmail(tag),
      name: "Group Test Student",
      role: "Student",
      user_type: "student",
      student_id: nim(tag),
      microsoft_tenant_id: microsoftTenantId,
      microsoft_subject: `test-microsoft-subject-${tag}`,
    })),
  ] });
  for (const tag of signedInTags) {
    const user = await prisma.user.findUnique({ where: { email: studentEmail(tag) }, select: { id: true, email: true } });
    if (!user) throw new Error(`Failed to seed test student ${tag}`);
    studentUsers.set(tag, user);
  }
  sessionToken = tokenFor("CALLER");
  const roster = (student_id: string, student_name: string, classId = className) =>
    ({ semester_id: semesterId, student_id, student_name, course_code: courseId, class: classId });
  await prisma.studentListTransaction.createMany({ data: [
    roster(nim("CALLER"), "Group Test Caller"),
    roster(nim("A"), "AYU (roster)"),
    roster(nim("B"), "BUDI (roster)"),
    roster(nim("C"), "Citra Roster"),
    roster(nim("D"), ""),
    roster(nim("E"), "Other Class Student", "LB02"),
    roster(nim("F"), "Fajar Roster"),
    roster(nim("G"), "Gita Roster"),
    roster(nim("DELETE-A"), "Deletion Student A"),
    roster(nim("DELETE-B"), "Deletion Student B"),
    roster(nim("REQ-NAMES"), "Requester Names"),
    roster(nim("REQ-BLANK"), "Requester Blank"),
    roster(nim("REQ-SPACE"), "Requester Space"),
    roster(nim("REQ-REPLY"), "Requester Reply"),
    roster(nim("I"), "Indah Roster"),
    // A trailing space, as the Excel enrolment import keeps from a string cell.
    roster(`${nim("H")} `, "Hana Roster"),
  ] });
});

after(async () => {
  if (databaseUrl) {
    await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId } });
    await prisma.classGroupCounter.deleteMany({ where: { semester_id: semesterId } });
    await prisma.studentListTransaction.deleteMany({ where: { semester_id: semesterId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${emailDomain}` } } });
  }
  await prisma.$disconnect();
});

describe("group members and names from the local database", {
  skip: databaseUrl ? false : "set TEST_DATABASE_URL to a migrated test database",
}, () => {
  it("names members from the user row, then the roster, then the NIM", async () => {
    const ids = [nim("A"), nim("B"), nim("C"), nim("D")];
    const response = await createGroup([nim("REQ-NAMES"), ...ids], "REQ-NAMES");
    assert.equal(response.status, 200, JSON.stringify(response.body));

    const rows = await savedMembers(ids);
    assert.deepEqual(rows.map(({ student_id, student_name, student_binusian_id }) =>
      [student_id, student_name, student_binusian_id]), [
      [nim("A"), "Ayu User", `BN-${suffix}`],
      [nim("B"), "Budi User", nim("B")],
      [nim("C"), "Citra Roster", nim("C")],
      [nim("D"), nim("D"), nim("D")],
    ]);
    assert.equal(new Set(rows.map((row) => row.group)).size, 1);
  });

  it("tells the student their group's number and members, but not the members' Binusian IDs", async () => {
    const response = await createGroup([nim("REQ-REPLY"), nim("I")], "REQ-REPLY");
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const group = response.body.data[0].group as number;
    const byNim = <T extends { student_id: string }>(rows: T[]) =>
      [...rows].sort((a, b) => a.student_id.localeCompare(b.student_id));
    const expected = byNim([
      { group, student_id: nim("REQ-REPLY"), student_name: "Group Test Student" },
      { group, student_id: nim("I"), student_name: "Indah User" },
    ]);
    assert.deepEqual(byNim(response.body.data), expected);

    // The page reads the group back the same way.
    const current = await request(app).get("/api/group/student/current")
      .set("Authorization", `Bearer ${tokenFor("REQ-REPLY")}`)
      .query({ semester_id: semesterId, course_id: courseId, class: className, student_id: nim("REQ-REPLY") });
    assert.equal(current.status, 200, JSON.stringify(current.body));
    assert.deepEqual(byNim(current.body.data), expected);

    // The saved row keeps the ID for the project upload to copy.
    assert.deepEqual((await savedMembers([nim("I")])).map((row) => row.student_binusian_id), [`BNI-${suffix}`]);
  });

  it("rejects students who are not on this class's roster, and saves nothing", async () => {
    const response = await createGroup([nim("CALLER"), nim("F"), nim("E"), nim("Z")]);
    assert.equal(response.status, 400);
    assert.equal(response.body.errors, `Not enrolled in this class: ${nim("E")}, ${nim("Z")}`);
    assert.equal((await savedMembers([nim("CALLER"), nim("F"), nim("E"), nim("Z")])).length, 0);
  });

  it("refuses a group that doesn't include the signed-in student, and saves nothing", async () => {
    const response = await createGroup([nim("F")]);
    assert.equal(response.status, 403, JSON.stringify(response.body));
    assert.equal(response.body.errors, "You can only create a group that includes you.");
    assert.equal((await savedMembers([nim("F")])).length, 0);
  });

  it("refuses a student outside the class without saying which listed students take it", async () => {
    const response = await createGroup([nim("OUTSIDER"), nim("F"), nim("E")], "OUTSIDER");
    assert.equal(response.status, 403, JSON.stringify(response.body));
    assert.equal(response.body.errors, "You aren't enrolled in this class.");
    assert.equal((await savedMembers([nim("OUTSIDER"), nim("F"), nim("E")])).length, 0);
  });

  it("rejects a member listed twice, ignoring case and spaces, and saves nothing", async () => {
    const response = await createGroup([nim("G").toUpperCase(), nim("F"), ` ${nim("G")} `]);
    assert.equal(response.status, 400);
    assert.equal(response.body.errors, `Listed more than once: ${nim("G").toUpperCase()}`);
    assert.equal((await savedMembers([nim("G"), nim("F")])).length, 0);
  });
  it("ignores blank member slots and saves the ID as requested", async () => {
    const requested = nim("G").toUpperCase();
    const response = await createGroup([nim("REQ-BLANK"), requested, "", "  "], "REQ-BLANK");
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const rows = await savedMembers([nim("G")]);
    assert.deepEqual(rows.map((row) => [row.student_id, row.student_name]), [[requested, "Gita Roster"]]);
  });

  it("saves the requested NIM when the roster's copy has a trailing space, and still marks the student as taken", async () => {
    const response = await createGroup([nim("REQ-SPACE"), nim("H")], "REQ-SPACE");
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const rows = await savedMembers([nim("H")]);
    assert.deepEqual(rows.map((row) => [row.student_id, row.student_name]), [[nim("H"), "Hana Roster"]]);

    // The member picker reads is_disable from the class list, which compares
    // the roster's "H " with the saved "H".
    const list = await request(app).get("/api/class/student/list")
      .set("Authorization", `Bearer ${sessionToken}`)
      .query({ semester_id: semesterId, course_id: courseId, class: className });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const taken = Object.fromEntries(list.body.data.map((student: { student_id: string; is_disable: number }) =>
      [student.student_id.trim(), student.is_disable]));
    assert.equal(taken[nim("H")], 1);
    assert.equal(taken[nim("F")], 0);
  });

  it("asks for a member when every slot is blank", async () => {
    const response = await createGroup(["", " "]);
    assert.equal(response.status, 400);
    assert.equal(response.body.errors, "Choose at least one group member");
  });

  it("allows a student to remove only a group they belong to", async () => {
    const ids = [nim("DELETE-A"), nim("DELETE-B")];
    const created = await createGroup(ids, "DELETE-A");
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const group = created.body.data[0].group as number;
    const where = { semester_id: semesterId, course_id: courseId, class: className, group };

    const outsider = tokenFor("OUTSIDER");
    const rejected = await request(app).patch("/api/group/lecturer/remove")
      .set("Authorization", `Bearer ${outsider}`)
      .send({ semester_id: semesterId, course_id: courseId, class: className, group });
    assert.equal(rejected.status, 403);
    assert.equal(await prisma.temporaryGroup.count({ where }), 2);

    const memberToken = tokenFor("DELETE-A");
    const removed = await request(app).patch("/api/group/lecturer/remove")
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ semester_id: semesterId, course_id: courseId, class: className, group });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(await prisma.temporaryGroup.count({ where }), 0);
  });

});
