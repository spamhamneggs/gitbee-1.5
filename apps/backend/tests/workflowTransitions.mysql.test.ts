import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { errorHandler } from "../api/middlewares/errorMiddleware.js";
import { ProjectStatus } from "../api/services/project/projectStatus.js";
import { deleteProjectsInSemester, ensureProjectStatuses } from "./projectFixtures.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = databaseUrl ?? "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "workflow-transition-test-secret";
process.env.COOKIE_NAME = "workflow_transition_test";
const { prisma } = await import("../api/prisma/client.js");
const { default: routes } = await import("../api/routes/Routes.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");

const app = express();
app.use(express.json(), cookieParser());
app.use("/api", routes);
app.use(errorHandler);

const run = randomBytes(5).toString("hex");
const domain = `workflow-${run}.example.test`;
const semesterId = `wf-${run}`;
const courseId = `WF-${run}`;
const lecturerCode = `WFL-${run}`;
// Teaches another class of the course, not the tests' own.
const otherLecturerCode = `WFO-${run}`;
const { Submitted, Graded, Reviewed, Finalized } = ProjectStatus;

let categoryId = 0;
let majorId = 0;
let technologyId = 0;
const tokens = { lecturer: "", scc: "", hop: "" };
const studentTokens = new Map<string, string>();
// Deleted by id afterwards: an email LIKE would scan and lock the whole user table.
const userIds: number[] = [];

const staff = async (role: string, code: string) => {
  const user = await prisma.user.create({
    data: { email: `${code.toLowerCase()}@${domain}`, name: `${role} ${code}`, role, user_type: "staff", lecturer_code: code },
  });
  userIds.push(user.id);
  return createLocalToken(user).token;
};

const student = async (studentId: string) => {
  const user = await prisma.user.create({
    data: { email: `${studentId.toLowerCase()}@${domain}`, name: `Student ${studentId}`, role: "Student", user_type: "student", student_id: studentId },
  });
  userIds.push(user.id);
  studentTokens.set(studentId, createLocalToken(user).token);
  return studentId;
};

let className = "";
let classes = 100;
/**
 * Moves on to a new class of the lecturer's. Finalizing a class has to grade
 * every project still Submitted in it, so tests can't share one.
 */
const newClass = async () => {
  className = `WF${++classes}`;
  await prisma.classTransaction.create({ data: {
    semester_id: semesterId, course_code: courseId, course_name: "Workflow", location: "Test",
    lecturer_code: lecturerCode, lecturer_name: "Workflow Lecturer", class: className,
  } });
};

let nextGroup = 1;
/** A project in this class at `status`, with the records a project in that state has. */
const createProject = async (status: number, records: { grade?: number; recommended?: number; outstanding?: number; member?: string } = {}) => {
  const group = nextGroup++;
  const project = await prisma.project.create({
    data: {
      lecturer_id: lecturerCode,
      student_leader_id: records.member ?? `S${group}-${run}`,
      is_disable: 0,
      projectDetail: { create: {
        title: `Group ${group}`, semester_id: semesterId, course_id: courseId, class: className, group,
        github_link: "", project_link: "", documentation: "", description: "", thumbnail: "",
        status_id: status, category_id: categoryId, major_id: majorId,
      } },
      ...(records.member ? { projectGroups: { create: {
        student_id: records.member, student_name: records.member, student_binusian_id: records.member,
      } } } : {}),
      ...(records.grade === undefined ? {} : { assessment: { create: { grade: records.grade, reason: "fixture" } } }),
      ...(records.recommended === undefined ? {} : { reviewedProject: { create: { is_recommended: records.recommended, feedback: "" } } }),
      ...(records.outstanding === undefined ? {} : { outstandingProject: { create: { is_outstanding: records.outstanding, feedback: "" } } }),
    },
  });
  return { id: project.id, group };
};

const state = async (projectId: number) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { projectDetail: true, assessment: true, reviewedProject: true, outstandingProject: true },
  });
  return project && {
    status: project.projectDetail?.status_id,
    title: project.projectDetail?.title,
    isDisable: project.is_disable,
    grade: project.assessment?.grade ?? null,
    recommended: project.reviewedProject?.is_recommended ?? null,
    outstanding: project.outstandingProject?.is_outstanding ?? null,
  };
};

const versionOf = async (projectId: number) =>
  (await prisma.projectDetail.findUniqueOrThrow({ where: { project_id: projectId }, select: { version: true } })).version;

/** What the lecturer's class page loads for the current class. */
const loadClassPageBody = async () => {
  const response = await request(app).get("/api/project/lecturer/class")
    .set("Authorization", `Bearer ${tokens.lecturer}`)
    .query({ semester_id: semesterId, course_id: courseId, class: className });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data as {
    updatedProjects: { id: number; projectDetail: { version: number } }[];
    finalizedAt: string | null;
  };
};

/** The version of each project the lecturer's class page shows, by project id. */
const loadClassPage = async () => {
  const projects = (await loadClassPageBody()).updatedProjects;
  return new Map(projects.map((project) => [project.id, project.projectDetail.version]));
};

// `versions` are what the lecturer's page loaded. Every project starts at 1.
const grade = (projectIds: number[], value = 5, versions = projectIds.map(() => 1), reason = "graded in test") =>
  request(app).post("/api/assessment/insert")
    .set("Authorization", `Bearer ${tokens.lecturer}`)
    .send({
      semester_id: semesterId, course_id: courseId, class: className, lecturer_id: lecturerCode,
      assessments: projectIds.map((id, index) => ({
        project_id: String(id), version: versions[index], grade: value, reason,
      })),
    });
const review = (projectId: number, isRecommended: unknown = 1) => request(app).post("/api/reviewed-project/scc/insert")
  .set("Authorization", `Bearer ${tokens.scc}`)
  .send({ project_id: projectId, is_recommended: isRecommended, feedback: "" });
const decide = (projectId: number, isOutstanding: unknown = 1) => request(app).post("/api/outstanding-project/hop/insert")
  .set("Authorization", `Bearer ${tokens.hop}`)
  .send({ project_id: projectId, is_outstanding: isOutstanding, feedback: "" });
const submit = (studentId: string, group: number, extra: Record<string, unknown> = {}) => request(app).post("/api/project/insert")
  .set("Authorization", `Bearer ${studentTokens.get(studentId)}`)
  .send({
    lecturer_id: lecturerCode, student_leader_id: studentId, title: `Group ${group}`,
    semester_id: semesterId, course_id: courseId, class: className,
    github_link: "https://github.com/example/repo", project_link: "https://example.test",
    documentation: "doc", video_link: "", thumbnail: "thumb", description: "workflow fixture",
    category_id: categoryId, major_id: majorId, gallery: ["image-1"],
    technology_ids: [technologyId], group, ...extra,
  });
const reserve = (studentId: string, group: number) => prisma.temporaryGroup.create({
  data: { semester_id: semesterId, course_id: courseId, class: className, group, student_id: studentId, student_name: studentId, student_binusian_id: studentId },
});
// A student deletes their own reserved group; the lecturer deletes any group in the class.
const removeGroup = (token: string, group: number) => request(app).patch("/api/group/lecturer/remove")
  .set("Authorization", `Bearer ${token}`)
  .send({ semester_id: semesterId, course_id: courseId, class: className, group });
const membersOf = async (projectId: number) => (await prisma.projectGroup.findMany({
  where: { project_id: projectId }, orderBy: { id: "asc" },
})).map((row) => row.student_id);
const reservedIn = (group: number) => prisma.temporaryGroup.count({ where: { semester_id: semesterId, group } });
const projectsIn = (group: number) => prisma.projectDetail.count({ where: { semester_id: semesterId, group } });

/**
 * Runs `run` with interactive transactions wrapped, so that the first
 * `tx[model][method]` call any of them makes runs `hook` as soon as it
 * returns, while that transaction is still open. Whatever the hook does uses
 * other connections, and requests it sends get ordinary transactions.
 */
const afterFirstCall = async <T>(model: string, method: string, hook: () => Promise<unknown>, run: () => Promise<T>) => {
  const original = prisma.$transaction as (...args: unknown[]) => Promise<unknown>;
  let fired = false;
  const intercept = (tx: object) => new Proxy(tx, {
    get(target, property) {
      const value = Reflect.get(target, property);
      if (property !== model || fired) return value;
      return new Proxy(value as object, {
        get(delegate, name) {
          const fn = Reflect.get(delegate, name) as (...args: unknown[]) => Promise<unknown>;
          if (name !== method || fired) return fn;
          return async (...args: unknown[]) => {
            const result = await fn.apply(delegate, args);
            if (!fired) {
              fired = true;
              await hook();
            }
            return result;
          };
        },
      });
    },
  });
  prisma.$transaction = ((first: unknown, ...rest: unknown[]) => typeof first === "function"
    ? original.call(prisma, (tx: object) => (first as (tx: object) => Promise<unknown>)(intercept(tx)), ...rest)
    : original.call(prisma, first, ...rest)) as typeof prisma.$transaction;
  try {
    const result = await run();
    assert.equal(fired, true, `no transaction called ${model}.${method}`);
    return result;
  } finally {
    prisma.$transaction = original as typeof prisma.$transaction;
  }
};
type Reply = Awaited<ReturnType<typeof submit>>;

/** For each step: a new project waiting for it, the request that takes it, and what that changes. */
const steps = {
  "an SCC review": async () => {
    const { id } = await createProject(Graded, { grade: 5 });
    return { id, send: () => review(id), result: { status: Reviewed, recommended: 1 } };
  },
  "a Head of Program decision": async () => {
    const { id } = await createProject(Reviewed, { grade: 5, recommended: 1 });
    return { id, send: () => decide(id), result: { status: Finalized, outstanding: 1 } };
  },
  "a grading": async () => {
    await newClass();
    const { id } = await createProject(Submitted);
    return { id, send: () => grade([id]), result: { status: Graded, grade: 5 } };
  },
  "a resubmission": async () => {
    const member = await student(`WX${nextGroup}-${run}`);
    const { id, group } = await createProject(Submitted, { member });
    return { id, send: () => submit(member, group, { title: "Edited" }), result: { title: "Edited" } };
  },
};

/**
 * Sends a request and makes its transaction lose a deadlock. A rival
 * transaction locks the project row, which every step needs after it has moved
 * the status. Once the step has locked the project_detail row, the rival asks
 * for that one too. The database rolls back the transaction that changed fewer
 * rows, so the rival also saves some images. It undoes everything afterwards.
 */
const loseDeadlock = async (projectId: number, send: () => PromiseLike<Reply>) => {
  const original = prisma.$transaction as (...args: unknown[]) => Promise<unknown>;
  // NOWAIT fails instead of waiting when another transaction has locked the row.
  const detailIsFree = () => prisma.$queryRaw`
    SELECT id FROM project_detail WHERE project_id = ${projectId} FOR UPDATE NOWAIT`.then(() => true, () => false);
  const undo = new Error("undo the rival");
  let deadlocks = 0;
  let reply: Promise<Reply> | undefined;
  try {
    await assert.rejects(prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM project WHERE id = ${projectId} FOR UPDATE`;
      await tx.gallery.createMany({ data: Array.from({ length: 50 }, () => ({ project_id: projectId, image: "rival" })) });
      // Count what happens to the request's own transactions from here on.
      prisma.$transaction = ((...args: unknown[]) => original.apply(prisma, args).catch((error: { code?: string }) => {
        if (error.code === "P2034") deadlocks++;
        throw error;
      })) as unknown as typeof prisma.$transaction;
      let answered = false;
      reply = Promise.resolve(send()).finally(() => { answered = true; });
      while (!answered && await detailIsFree()) await sleep(5);
      await tx.$queryRaw`SELECT id FROM project_detail WHERE project_id = ${projectId} FOR UPDATE`;
      throw undo;
    }), undo);
    return { reply: await reply!, deadlocks };
  } finally {
    prisma.$transaction = original as typeof prisma.$transaction;
  }
};

before(async () => {
  if (!databaseUrl) return;
  await ensureProjectStatuses(prisma);
  categoryId = (await prisma.category.create({ data: { name: `category-${run}` } })).id;
  majorId = (await prisma.major.create({ data: { name: `major-${run}` } })).id;
  technologyId = (await prisma.technology.create({ data: { name: `technology-${run}` } })).id;
  tokens.lecturer = await staff("Lecturer", lecturerCode);
  tokens.scc = await staff("SCC", `WFS-${run}`);
  tokens.hop = await staff("HoP", `WFH-${run}`);
  const hop = await prisma.user.findUniqueOrThrow({ where: { email: `wfh-${run}@${domain}` } });
  await prisma.hoPMajor.create({ data: { user_id: hop.id, major_id: majorId } });
  await prisma.classTransaction.create({ data: {
    semester_id: semesterId, course_code: courseId, course_name: "Workflow", location: "Test",
    lecturer_code: otherLecturerCode, lecturer_name: "Other Lecturer", class: "WF02",
  } });
});

after(async () => {
  if (databaseUrl) {
    await deleteProjectsInSemester(prisma, semesterId);
    await prisma.temporaryGroup.deleteMany({ where: { semester_id: semesterId } });
    await prisma.class.deleteMany({ where: { semester_id: semesterId } });
    await prisma.classTransaction.deleteMany({ where: { semester_id: semesterId } });
    await prisma.hoPMajor.deleteMany({ where: { major_id: majorId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.technology.deleteMany({ where: { id: technologyId } });
    await prisma.major.deleteMany({ where: { id: majorId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
  }
  await prisma.$disconnect();
});

describe("workflow state transitions against MySQL", {
  skip: databaseUrl ? false : "set TEST_DATABASE_URL to a migrated test database",
}, () => {
  beforeEach(newClass);

  it("walks a project through every step once, then refuses each step again", async () => {
    const leader = await student(`WA-${run}`);
    await reserve(leader, 900);

    // The request can't choose the starting state.
    const submitted = await submit(leader, 900, { status_id: Finalized, is_disable: 1 });
    assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
    const projectId: number = submitted.body.data.newProject.id;
    assert.deepEqual(await state(projectId), {
      status: Submitted, title: "Group 900", isDisable: 0, grade: null, recommended: null, outstanding: null,
    });

    for (const step of [() => grade([projectId], 5), () => review(projectId, 1), () => decide(projectId, 1)]) {
      const response = await step();
      assert.equal(response.status, 200, JSON.stringify(response.body));
    }
    const finalized = { status: Finalized, title: "Group 900", isDisable: 0, grade: 5, recommended: 1, outstanding: 1 };
    assert.deepEqual(await state(projectId), finalized);

    assert.equal((await grade([projectId], 1)).status, 409);
    assert.equal((await review(projectId, 0)).status, 409);
    assert.equal((await decide(projectId, 0)).status, 409);
    assert.equal((await submit(leader, 900, { title: "Too late" })).status, 409);
    assert.deepEqual(await state(projectId), finalized);
  });

  it("refuses steps that skip ahead", async () => {
    const submitted = await createProject(Submitted);
    const graded = await createProject(Graded, { grade: 5 });

    const reviewSubmitted = await review(submitted.id);
    assert.equal(reviewSubmitted.status, 409);
    assert.match(reviewSubmitted.body.errors, /isn't waiting for an SCC review/);
    const decideSubmitted = await decide(submitted.id);
    assert.equal(decideSubmitted.status, 409);
    assert.match(decideSubmitted.body.errors, /isn't waiting for a Head of Program decision/);
    assert.equal((await decide(graded.id)).status, 409);

    assert.deepEqual(await state(submitted.id), {
      status: Submitted, title: `Group ${submitted.group}`, isDisable: 0, grade: null, recommended: null, outstanding: null,
    });
    assert.deepEqual(await state(graded.id), {
      status: Graded, title: `Group ${graded.group}`, isDisable: 0, grade: 5, recommended: null, outstanding: null,
    });
  });

  it("refuses to grade a project again, which used to move it backwards", async () => {
    const reviewed = await createProject(Reviewed, { grade: 5, recommended: 1 });
    const fresh = await createProject(Submitted);
    const classRows = await prisma.class.count({ where: { semester_id: semesterId } });

    const response = await grade([reviewed.id]);
    assert.equal(response.status, 409);
    assert.match(response.body.errors, /changed or graded after the page loaded/);
    // One graded project fails the whole batch, so the fresh one stays ungraded.
    assert.equal((await grade([fresh.id, reviewed.id])).status, 409);

    assert.equal((await state(reviewed.id))?.status, Reviewed);
    assert.equal((await state(reviewed.id))?.grade, 5);
    assert.equal((await state(fresh.id))?.status, Submitted);
    assert.equal((await state(fresh.id))?.grade, null);
    assert.equal(await prisma.class.count({ where: { semester_id: semesterId } }), classRows);
  });

  it("only reviews projects in the SCC queue and only decides projects the SCC recommended", async () => {
    const lowGrade = await createProject(Graded, { grade: 3 });
    const notRecommended = await createProject(Reviewed, { grade: 5, recommended: 0 });

    assert.equal((await review(lowGrade.id)).status, 409);
    assert.equal((await decide(notRecommended.id)).status, 409);
    assert.equal((await review(999_999_999)).status, 404);

    assert.equal((await state(lowGrade.id))?.status, Graded);
    assert.equal((await state(lowGrade.id))?.recommended, null);
    assert.equal((await state(notRecommended.id))?.status, Reviewed);
    assert.equal((await state(notRecommended.id))?.outstanding, null);
  });

  it("rejects review values other than 0 and 1 and leaves the status alone", async () => {
    const graded = await createProject(Graded, { grade: 5 });
    const reviewed = await createProject(Reviewed, { grade: 5, recommended: 1 });

    for (const value of [2, 7, -1, 0.5, "1", true, null]) {
      assert.equal((await review(graded.id, value)).status, 400, `is_recommended ${JSON.stringify(value)}`);
      assert.equal((await decide(reviewed.id, value)).status, 400, `is_outstanding ${JSON.stringify(value)}`);
    }
    assert.deepEqual(await state(graded.id), {
      status: Graded, title: `Group ${graded.group}`, isDisable: 0, grade: 5, recommended: null, outstanding: null,
    });
    assert.deepEqual(await state(reviewed.id), {
      status: Reviewed, title: `Group ${reviewed.group}`, isDisable: 0, grade: 5, recommended: 1, outstanding: null,
    });
  });

  it("lets only one of two simultaneous requests for the same step through", async () => {
    for (let round = 0; round < 3; round++) {
      const submitted = await createProject(Submitted);
      const gradings = await Promise.all([grade([submitted.id], 5), grade([submitted.id], 4)]);
      assert.deepEqual(gradings.map((response) => response.status).sort(), [200, 409], JSON.stringify(gradings.map((r) => r.body)));
      assert.equal((await state(submitted.id))?.grade, gradings[0]!.status === 200 ? 5 : 4);

      const graded = await createProject(Graded, { grade: 5 });
      const reviews = await Promise.all([review(graded.id, 1), review(graded.id, 0)]);
      assert.deepEqual(reviews.map((response) => response.status).sort(), [200, 409], JSON.stringify(reviews.map((r) => r.body)));
      assert.equal((await state(graded.id))?.recommended, reviews[0]!.status === 200 ? 1 : 0);

      const reviewed = await createProject(Reviewed, { grade: 5, recommended: 1 });
      const decisions = await Promise.all([decide(reviewed.id, 1), decide(reviewed.id, 0)]);
      assert.deepEqual(decisions.map((response) => response.status).sort(), [200, 409], JSON.stringify(decisions.map((r) => r.body)));
      assert.equal((await state(reviewed.id))?.outstanding, decisions[0]!.status === 200 ? 1 : 0);
    }
  });

  for (const [step, prepare] of Object.entries(steps)) {
    it(`doesn't make ${step} wait for another project in the same state`, async () => {
      // The other project comes first in every index, so a search by status would reach it first.
      const other = await prepare();
      const project = await prepare();
      const before = await state(project.id);

      // Another request has moved the other project on but hasn't committed yet.
      const response = await prisma.$transaction(async (tx) => {
        await tx.projectDetail.update({ where: { project_id: other.id }, data: { status_id: { increment: 1 } } });
        return project.send();
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.deepEqual(await state(project.id), { ...before, ...project.result });
    });

    it(`runs ${step} again when the database rolls it back to break a deadlock`, async () => {
      const project = await prepare();
      const before = await state(project.id);
      const version = await versionOf(project.id);

      const { reply, deadlocks } = await loseDeadlock(project.id, project.send);
      assert.ok(deadlocks > 0, "the request's transaction never lost a deadlock");
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      // Saved once: the first attempt left nothing behind.
      assert.deepEqual(await state(project.id), { ...before, ...project.result });
      // An upload and a grade each add 1, once.
      assert.equal(await versionOf(project.id), step === "a resubmission" || step === "a grading" ? version + 1 : version);
    });
  }

  it("updates a Submitted project in place and keeps the admin's disable flag", async () => {
    const leader = await student(`WB-${run}`);
    const member = await student(`WC-${run}`);
    await reserve(leader, 901);
    await reserve(member, 901);
    const first = await submit(leader, 901);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const projectId: number = first.body.data.newProject.id;
    await prisma.project.update({ where: { id: projectId }, data: { is_disable: 1 } });
    assert.equal(await versionOf(projectId), 1);

    const second = await submit(member, 901, {
      title: "Edited", gallery: ["image-1", "image-2"], status_id: Graded, is_disable: 0,
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.data.newProject.id, projectId);
    assert.equal(second.body.data.newProject.student_leader_id, member);
    assert.deepEqual(await state(projectId), {
      status: Submitted, title: "Edited", isDisable: 1, grade: null, recommended: null, outstanding: null,
    });
    assert.equal(await prisma.gallery.count({ where: { project_id: projectId } }), 2);
    assert.equal(await prisma.projectGroup.count({ where: { project_id: projectId } }), 2);
    assert.equal(await prisma.projectDetail.count({ where: { semester_id: semesterId, group: 901 } }), 1);
    assert.equal(await versionOf(projectId), 2);
  });

  it("accepts a resubmission that changes nothing", async () => {
    // MySQL can report 0 affected rows for an UPDATE that changes no values,
    // which would look like a graded project. The version changes every time.
    const leader = await student(`WG-${run}`);
    await reserve(leader, 902);
    const first = await submit(leader, 902);
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const again = await submit(leader, 902);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.data.newProject.id, first.body.data.newProject.id);
    assert.equal((await state(first.body.data.newProject.id))?.status, Submitted);
    assert.equal(await versionOf(first.body.data.newProject.id), 2);
  });

  it("refuses a resubmission once graded and keeps the grade, review and decision", async () => {
    for (const [status, records] of [
      [Graded, { grade: 2 }],
      [Reviewed, { grade: 5, recommended: 1 }],
      [Finalized, { grade: 5, recommended: 1, outstanding: 1 }],
    ] as const) {
      const member = await student(`WD${status}-${run}`);
      const project = await createProject(status, { ...records, member });
      const before = await state(project.id);

      const response = await submit(member, project.group, { title: "Replaced" });
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.match(response.body.errors, /already been graded/);
      assert.deepEqual(await state(project.id), before);
      assert.equal(await prisma.projectGroup.count({ where: { project_id: project.id } }), 1);
    }
  });

  it("refuses a resubmission when a grade is committed after it read the project as Submitted", async () => {
    const member = await student(`WE-${run}`);
    const project = await createProject(Submitted, { member });

    // Commit a grade from another connection right after the resubmission's
    // transaction has read the project. Deleting and recreating the project
    // (the old resubmit) would cascade to this grade and return 200.
    const response = await afterFirstCall("project", "findFirst", async () => {
      await prisma.projectDetail.update({ where: { project_id: project.id }, data: { status_id: Graded } });
      await prisma.assessment.create({ data: { project_id: project.id, grade: 4, reason: "graded mid-submit" } });
    }, () => submit(member, project.group, { title: "Replaced" }));

    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.deepEqual(await state(project.id), {
      status: Graded, title: `Group ${project.group}`, isDisable: 0, grade: 4, recommended: null, outstanding: null,
    });
  });

  it("grades only the version the lecturer saw, and keeps the grade, when a resubmission and the grading run at once", async () => {
    for (let round = 0; round < 5; round++) {
      await newClass();
      const member = await student(`WF${round}-${run}`);
      const project = await createProject(Submitted, { member });
      // The lecturer's page has version 1 when both requests go out.
      const [resubmitted, graded] = await Promise.all([
        submit(member, project.group, { title: `Edited ${round}` }),
        grade([project.id], 4, [1]),
      ]);

      // Whichever commits first wins, and the other is refused.
      assert.deepEqual([resubmitted.status, graded.status].sort(), [200, 409],
        JSON.stringify([resubmitted.body, graded.body]));
      assert.deepEqual(await state(project.id), graded.status === 200
        ? { status: Graded, title: `Group ${project.group}`, isDisable: 0, grade: 4, recommended: null, outstanding: null }
        : { status: Submitted, title: `Edited ${round}`, isDisable: 0, grade: null, recommended: null, outstanding: null });
      assert.equal(await prisma.projectDetail.count({ where: { semester_id: semesterId, group: project.group } }), 1);
    }
  });

  it("refuses to grade a project resubmitted after the page loaded, until the page is reloaded", async () => {
    const leader = await student(`WM-${run}`);
    await reserve(leader, 906);
    const first = await submit(leader, 906, { title: "v1" });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const projectId: number = first.body.data.newProject.id;
    const unchanged = await createProject(Submitted);
    const loaded = await loadClassPage();
    assert.equal(loaded.get(projectId), 1);

    const swappedTitle = "v2, swapped in after the page loaded";
    const swapped = await submit(leader, 906, { title: swappedTitle });
    assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
    const classRows = await prisma.class.count({ where: { semester_id: semesterId } });

    const stale = await grade([unchanged.id, projectId], 5, [loaded.get(unchanged.id)!, loaded.get(projectId)!]);
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.match(stale.body.errors, /changed or graded after the page loaded/);
    // The whole batch is refused, so the unchanged project isn't graded either.
    assert.deepEqual(await state(projectId), {
      status: Submitted, title: swappedTitle, isDisable: 0, grade: null, recommended: null, outstanding: null,
    });
    assert.equal((await state(unchanged.id))?.grade, null);
    assert.equal(await prisma.class.count({ where: { semester_id: semesterId } }), classRows);

    // A grade has to say which version it's for.
    const unversioned = await request(app).post("/api/assessment/insert")
      .set("Authorization", `Bearer ${tokens.lecturer}`)
      .send({
        semester_id: semesterId, course_id: courseId, class: className, lecturer_id: lecturerCode,
        assessments: [{ project_id: String(projectId), grade: 5 }],
      });
    assert.equal(unversioned.status, 400, JSON.stringify(unversioned.body));
    assert.equal((await state(projectId))?.status, Submitted);

    const reloaded = await loadClassPage();
    assert.equal(reloaded.get(projectId), 2);
    const graded = await grade([unchanged.id, projectId], 5, [reloaded.get(unchanged.id)!, reloaded.get(projectId)!]);
    assert.equal(graded.status, 200, JSON.stringify(graded.body));
    assert.deepEqual(await state(projectId), {
      status: Graded, title: swappedTitle, isDisable: 0, grade: 5, recommended: null, outstanding: null,
    });
  });

  it("refuses to finalize without a project uploaded after the page loaded, until the page is reloaded", async () => {
    const onPage = await createProject(Submitted);
    const loaded = await loadClassPage();
    const leader = await student(`WZ-${run}`);
    await reserve(leader, 915);
    const late = await submit(leader, 915);
    assert.equal(late.status, 200, JSON.stringify(late.body));
    const lateId: number = late.body.data.newProject.id;

    // This used to finalize the class and leave the late project without a grade.
    const refused = await grade([onPage.id], 5, [loaded.get(onPage.id)!]);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.errors, /uploaded, changed or graded after the page loaded/);
    // An empty list used to finalize the class with nothing graded.
    const empty = await grade([]);
    assert.equal(empty.status, 400, JSON.stringify(empty.body));
    assert.equal((await state(onPage.id))?.status, Submitted);
    assert.equal((await state(onPage.id))?.grade, null);
    assert.equal(await prisma.class.count({ where: { semester_id: semesterId, class: className } }), 0);

    const reloaded = await loadClassPage();
    assert.deepEqual([...reloaded.keys()].sort((a, b) => a - b), [onPage.id, lateId]);
    const graded = await grade([...reloaded.keys()], 5, [...reloaded.values()]);
    assert.equal(graded.status, 200, JSON.stringify(graded.body));
    assert.equal((await state(onPage.id))?.grade, 5);
    assert.equal((await state(lateId))?.grade, 5);
  });

  it("still takes and grades an upload after the class was finalized, and keeps one class row", async () => {
    const first = await createProject(Submitted);
    assert.equal((await grade([first.id])).status, 200);
    const finalized = await prisma.class.findFirstOrThrow({ where: { semester_id: semesterId, class: className } });

    // Finalizing doesn't close uploads.
    const leader = await student(`WY-${run}`);
    await reserve(leader, 916);
    const uploaded = await submit(leader, 916);
    assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
    const lateId: number = uploaded.body.data.newProject.id;

    // The class's other projects already have a grade, so they aren't in the list.
    const graded = await grade([lateId], 4);
    assert.equal(graded.status, 200, JSON.stringify(graded.body));
    assert.equal((await state(lateId))?.grade, 4);
    assert.equal((await state(first.id))?.grade, 5);
    // Grading the class twice used to add a second row.
    assert.deepEqual(await prisma.class.findMany({ where: { semester_id: semesterId, class: className } }), [finalized]);
  });

  it("corrects a grade while the project is Graded, from a page loaded after the last grading", async () => {
    const project = await createProject(Submitted);
    assert.equal((await grade([project.id], 5, [1], "first look")).status, 200);
    const before = await prisma.assessment.findUniqueOrThrow({ where: { project_id: project.id } });

    const loaded = await loadClassPage();
    assert.equal(loaded.get(project.id), 2);
    const corrected = await grade([project.id], 3, [2], "second look");
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));

    assert.deepEqual(await state(project.id), {
      status: Graded, title: `Group ${project.group}`, isDisable: 0, grade: 3, recommended: null, outstanding: null,
    });
    const after = await prisma.assessment.findUniqueOrThrow({ where: { project_id: project.id } });
    assert.deepEqual(after, { ...before, grade: 3, reason: "second look" });
    assert.equal(await prisma.class.count({ where: { semester_id: semesterId, class: className } }), 1);
  });

  it("corrects a grade on its own while a later upload still waits for its first grade", async () => {
    const project = await createProject(Submitted);
    assert.equal((await grade([project.id], 5)).status, 200);
    const late = await createProject(Submitted);

    // A correction isn't a finalize, so the late project doesn't have to be in it.
    const corrected = await grade([project.id], 2, [2]);
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal((await state(project.id))?.grade, 2);
    assert.equal((await state(late.id))?.status, Submitted);

    // The late project is then graded on its own.
    const finalized = await grade([late.id], 4);
    assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
    assert.equal((await state(late.id))?.grade, 4);
    assert.equal((await state(project.id))?.grade, 2);
  });

  it("refuses a finalize that also lists graded projects, as a page opened before Task 7.2 sends", async () => {
    // The old page sent every project of the class, with 1 star and no reason
    // for those it hadn't rated, and saving them as corrections reset them.
    const graded = await createProject(Submitted);
    assert.equal((await grade([graded.id], 5, [1], "kept")).status, 200);
    const late = await createProject(Submitted);

    const oldPage = await grade([late.id, graded.id], 1, [1, 2], "");
    assert.equal(oldPage.status, 409, JSON.stringify(oldPage.body));
    assert.match(oldPage.body.errors, /Check them and try again/);
    assert.equal((await state(late.id))?.status, Submitted);
    const kept = await prisma.assessment.findUniqueOrThrow({ where: { project_id: graded.id } });
    assert.deepEqual([kept.grade, kept.reason], [5, "kept"]);
    assert.equal(await versionOf(graded.id), 2);
  });

  it("returns when the class was first finalized, which a late grading doesn't move", async () => {
    const before = await loadClassPageBody();
    assert.equal(before.finalizedAt, null);
    const first = await createProject(Submitted);
    assert.equal((await grade([first.id])).status, 200);
    const row = await prisma.class.findFirstOrThrow({ where: { semester_id: semesterId, class: className } });

    const late = await createProject(Submitted);
    assert.equal((await grade([late.id], 4)).status, 200);
    assert.equal((await loadClassPageBody()).finalizedAt, row.finalized_at.toISOString());
  });

  it("refuses a correction sent from a page loaded before another grading, and keeps that grade", async () => {
    const project = await createProject(Submitted);
    // Two lecturers' pages both loaded version 1.
    assert.equal((await grade([project.id], 4, [1])).status, 200);
    const stale = await grade([project.id], 1, [1]);
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.match(stale.body.errors, /graded after the page loaded/);
    assert.equal((await state(project.id))?.grade, 4);
  });

  it("refuses an SCC review when the lecturer lowers the grade below the queue during it", async () => {
    const project = await createProject(Submitted);
    assert.equal((await grade([project.id], 5)).status, 200);

    // The review has read the project, so its snapshot still holds grade 5,
    // when the correction commits.
    let corrected: Reply | undefined;
    const reviewed = await afterFirstCall("projectDetail", "findUnique", async () => {
      corrected = await grade([project.id], 3, [await versionOf(project.id)]);
    }, () => review(project.id));

    assert.equal(corrected?.status, 200, JSON.stringify(corrected?.body));
    assert.equal(reviewed.status, 409, JSON.stringify(reviewed.body));
    assert.match(reviewed.body.errors, /isn't waiting for an SCC review/);
    assert.deepEqual(await state(project.id), {
      status: Graded, title: `Group ${project.group}`, isDisable: 0, grade: 3, recommended: null, outstanding: null,
    });
  });

  it("refuses a grade outside 1-5, a project id that isn't a number and an empty list, and writes nothing", async () => {
    const project = await createProject(Submitted);
    const send = (assessments: unknown[]) => request(app).post("/api/assessment/insert")
      .set("Authorization", `Bearer ${tokens.lecturer}`)
      .send({ semester_id: semesterId, course_id: courseId, class: className, lecturer_id: lecturerCode, assessments });

    for (const assessments of [
      [{ project_id: String(project.id), version: 1, grade: 999 }],
      [{ project_id: String(project.id), version: 1, grade: 0 }],
      [{ project_id: "abc", version: 1, grade: 5 }],
      [],
    ]) {
      const response = await send(assessments);
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.doesNotMatch(JSON.stringify(response.body), /prisma|invocation/i);
    }
    assert.equal((await state(project.id))?.status, Submitted);
    assert.equal(await prisma.class.count({ where: { semester_id: semesterId, class: className } }), 0);
  });

  it("saves the reserved group as the members and ignores a member list in the request", async () => {
    const leader = await student(`WI-${run}`);
    const teammate = await student(`WJ-${run}`);
    const outsider = await student(`WK-${run}`);
    await reserve(leader, 904);
    await reserve(teammate, 904);

    // The leader leaves their teammate out and adds a real outsider and a made-up NIM.
    const first = await submit(leader, 904, { group_members: [leader, outsider, `GHOST-${run}`] });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const projectId: number = first.body.data.newProject.id;
    assert.deepEqual(await membersOf(projectId), [leader, teammate]);
    assert.equal(await reservedIn(904), 0);

    // The teammate the request left out can still resubmit.
    const byTeammate = await submit(teammate, 904, { title: "Edited by the teammate" });
    assert.equal(byTeammate.status, 200, JSON.stringify(byTeammate.body));

    // Listing themselves doesn't let the outsider take the project over.
    const takeover = await submit(outsider, 904, { title: "Taken over", group_members: [outsider] });
    assert.equal(takeover.status, 409, JSON.stringify(takeover.body));
    assert.match(takeover.body.errors, /not a member of this group/);
    assert.equal((await state(projectId))?.title, "Edited by the teammate");

    // A resubmit keeps the saved members, whatever list it sends.
    const narrowed = await submit(leader, 904, { group_members: [leader] });
    assert.equal(narrowed.status, 200, JSON.stringify(narrowed.body));
    assert.deepEqual(await membersOf(projectId), [leader, teammate]);
  });

  it("refuses a lecturer who isn't assigned to the class and writes nothing", async () => {
    const leader = await student(`WL-${run}`);
    await reserve(leader, 905);

    const unassigned = await submit(leader, 905, { lecturer_id: otherLecturerCode });
    assert.equal(unassigned.status, 400, JSON.stringify(unassigned.body));
    assert.match(unassigned.body.errors, /lecturer must be assigned to this class/);
    assert.equal(await prisma.projectDetail.count({ where: { semester_id: semesterId, group: 905 } }), 0);
    assert.equal(await prisma.temporaryGroup.count({ where: { semester_id: semesterId, group: 905 } }), 1);

    const first = await submit(leader, 905);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const projectId: number = first.body.data.newProject.id;

    const switched = await submit(leader, 905, { lecturer_id: otherLecturerCode, title: "Switched" });
    assert.equal(switched.status, 400, JSON.stringify(switched.body));
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, include: { projectDetail: true } });
    assert.equal(project.lecturer_id, lecturerCode);
    assert.equal(project.projectDetail?.title, "Group 905");
    assert.equal(project.projectDetail?.version, 1);
  });

  it("refuses an upload when a member deletes the group while it runs, and saves nothing", async () => {
    const leader = await student(`WN-${run}`);
    const teammate = await student(`WO-${run}`);
    await reserve(leader, 907);
    await reserve(teammate, 907);

    // The teammate leaves right after the upload has read the group. Saving
    // the upload anyway would make them a member of a group they deleted.
    let deleted: Reply | undefined;
    const uploaded = await afterFirstCall("temporaryGroup", "findMany", async () => {
      deleted = await removeGroup(studentTokens.get(teammate)!, 907);
    }, () => submit(leader, 907));

    assert.equal(deleted?.status, 200, JSON.stringify(deleted?.body));
    assert.equal(uploaded.status, 409, JSON.stringify(uploaded.body));
    assert.match(uploaded.body.errors, /group changed while you were uploading/);
    assert.equal(await projectsIn(907), 0);
    assert.equal(await prisma.project.count({ where: { student_leader_id: leader } }), 0);
    assert.equal(await reservedIn(907), 0);
  });

  for (const deleter of ["teammate", "lecturer"] as const) {
    it(`refuses a ${deleter}'s group delete when the group's upload commits during it, and keeps the members`, async () => {
      const group = deleter === "teammate" ? 908 : 909;
      const leader = await student(`W${group}L-${run}`);
      const teammate = await student(`W${group}T-${run}`);
      await reserve(leader, group);
      await reserve(teammate, group);

      // The upload commits right after the delete has read the group. The
      // delete then finds no rows left, which used to report success.
      let uploaded: Reply | undefined;
      const token = deleter === "teammate" ? studentTokens.get(teammate)! : tokens.lecturer;
      const deleted = await afterFirstCall("temporaryGroup", "findMany", async () => {
        uploaded = await submit(leader, group);
      }, () => removeGroup(token, group));

      assert.equal(uploaded?.status, 200, JSON.stringify(uploaded?.body));
      assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
      assert.match(deleted.body.errors, /uploaded while you were deleting the group/);
      assert.deepEqual(await membersOf(uploaded?.body.data.newProject.id), [leader, teammate]);
      assert.equal(await reservedIn(group), 0);
    });
  }

  it("tells the second of two simultaneous deletes that nothing was left, without an error", async () => {
    const leader = await student(`WS-${run}`);
    const teammate = await student(`WT-${run}`);
    await reserve(leader, 912);
    await reserve(teammate, 912);

    // The lecturer deletes the group right after the teammate's delete has read it.
    let first: Reply | undefined;
    const second = await afterFirstCall("temporaryGroup", "findMany", async () => {
      first = await removeGroup(tokens.lecturer, 912);
    }, () => removeGroup(studentTokens.get(teammate)!, 912));

    assert.equal(first?.status, 200, JSON.stringify(first?.body));
    assert.equal(first?.body.data.count, 2);
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.data.count, 0);
    assert.equal(await reservedIn(912), 0);
  });

  it("still lets the lecturer delete a group that no longer exists", async () => {
    const response = await removeGroup(tokens.lecturer, 911);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data.count, 0);
  });

  it("tells a member and the lecturer that a group which already uploaded its project can't be deleted", async () => {
    const leader = await student(`WU-${run}`);
    const teammate = await student(`WV-${run}`);
    const outsider = await student(`WW-${run}`);
    await reserve(leader, 913);
    await reserve(teammate, 913);
    const uploaded = await submit(leader, 913);
    assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));

    // Both delete from a page loaded before the upload. The rows are gone,
    // which used to give the member 403 and the lecturer 200 with count 0.
    for (const token of [studentTokens.get(teammate)!, tokens.lecturer]) {
      const response = await removeGroup(token, 913);
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.match(response.body.errors, /already uploaded its project/);
    }
    // A student outside the group is still just refused.
    const outside = await removeGroup(studentTokens.get(outsider)!, 913);
    assert.equal(outside.status, 403, JSON.stringify(outside.body));
    assert.equal(outside.body.errors, "You can only delete your own group");
    assert.deepEqual(await membersOf(uploaded.body.data.newProject.id), [leader, teammate]);
  });

  it("saves the class record's spelling of the lecturer, semester, course and class", async () => {
    const leader = await student(`WR-${run}`);
    await reserve(leader, 910);

    // The database matches these ignoring case and trailing spaces.
    const first = await submit(leader, 910, {
      lecturer_id: `${lecturerCode.toLowerCase()}  `, semester_id: semesterId.toUpperCase(),
      course_id: courseId.toLowerCase(), class: `${className.toLowerCase()} `,
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const projectId: number = first.body.data.newProject.id;
    assert.equal(first.body.data.newProject.lecturer_id, lecturerCode);
    const detail = first.body.data.newProjectDetail;
    assert.deepEqual([detail.semester_id, detail.course_id, detail.class], [semesterId, courseId, className]);

    // A resubmit spelled another way doesn't change them.
    const again = await submit(leader, 910, { lecturer_id: `${lecturerCode.toLowerCase()} `, class: className.replace("W", "w") });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const saved = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, include: { projectDetail: true } });
    assert.equal(saved.lecturer_id, lecturerCode);
    assert.deepEqual(
      [saved.projectDetail?.semester_id, saved.projectDetail?.course_id, saved.projectDetail?.class],
      [semesterId, courseId, className],
    );
  });

  it("saves the request's spelling of a class whose class record spelling is too long for project_detail", async () => {
    // MariaDB ignores combining accents when it compares, so this 22-character
    // class record is the class the upload calls WF03. project_detail holds 20
    // characters, so saving the record's spelling would fail the upload.
    await prisma.classTransaction.create({ data: {
      semester_id: semesterId, course_code: courseId, course_name: "Workflow", location: "Test",
      lecturer_code: lecturerCode, lecturer_name: "Workflow Lecturer", class: `W${"\u0301".repeat(18)}F03`,
    } });
    const leader = await student(`WX-${run}`);
    await prisma.temporaryGroup.create({ data: {
      semester_id: semesterId, course_id: courseId, class: "WF03", group: 914,
      student_id: leader, student_name: leader, student_binusian_id: leader,
    } });

    const response = await submit(leader, 914, { class: "WF03" });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const saved = await prisma.projectDetail.findUniqueOrThrow({ where: { project_id: response.body.data.newProject.id } });
    assert.deepEqual([saved.semester_id, saved.course_id, saved.class], [semesterId, courseId, "WF03"]);
    assert.equal(await prisma.temporaryGroup.count({ where: { semester_id: semesterId, group: 914 } }), 0);
  });

  it("refuses a grade past the INT column before the database sees it", async () => {
    const project = await createProject(Submitted);
    // This used to reach the insert and fail there (a 500 since Task 7.1).
    const outOfRange = await grade([project.id], 2147483648);
    assert.equal(outOfRange.status, 400, JSON.stringify(outOfRange.body));
    assert.equal((await state(project.id))?.status, Submitted);
  });

  it("caps the grading reason at 4000 characters, like SCC and HoP feedback", async () => {
    const project = await createProject(Submitted);
    const tooLong = await grade([project.id], 5, [1], "x".repeat(4001));
    assert.equal(tooLong.status, 400, JSON.stringify(tooLong.body));
    assert.equal((await state(project.id))?.status, Submitted);

    const longest = await grade([project.id], 5, [1], "x".repeat(4000));
    assert.equal(longest.status, 200, JSON.stringify(longest.body));
    const assessment = await prisma.assessment.findUniqueOrThrow({ where: { project_id: project.id } });
    assert.equal(assessment.reason.length, 4000);
  });
});
