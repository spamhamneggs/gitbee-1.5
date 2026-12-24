import assert from "node:assert/strict";
import { after, describe, it, type TestContext } from "node:test";
import express, { type RequestHandler } from "express";
import request from "supertest";
import { errorHandler } from "../api/middlewares/errorMiddleware.js";
import { Prisma } from "../api/prisma/generated/prisma/client.js";
import { ServiceError } from "../api/utils/response/response.js";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
const { prisma } = await import("../api/prisma/client.js");
const { default: AssessmentService } = await import("../api/services/assessment/assessmentService.js");
const { default: OutstandingProjectService } = await import("../api/services/outstandingProject/outstandingProjectService.js");
const { default: ProjectService } = await import("../api/services/project/projectService.js");
const { default: ReviewedProjectService } = await import("../api/services/reviewedProject/reviewedProjectService.js");
const { default: AssessmentHandler } = await import("../api/handlers/assessment/assessmentHandler.js");
const { default: ReviewedProjectHandler } = await import("../api/handlers/reviewedProject/reviewedProjectHandler.js");
const { default: OutstandingProjectHandler } = await import("../api/handlers/outstandingProject/outstandingProjectHandler.js");
const { default: ProjectHandler } = await import("../api/handlers/project/projectHandler.js");

after(async () => {
  await prisma.$disconnect();
});

type Args = { where?: Record<string, unknown>; data?: Record<string, unknown> };

// Restores the real method, so a test can swap in several transactions.
const realTransaction = prisma.$transaction;
const useTransaction = (t: TestContext, tx: object) => {
  prisma.$transaction = (async (callback: (transaction: never) => Promise<unknown>) =>
    callback(tx as never)) as unknown as typeof prisma.$transaction;
  t.after(() => { prisma.$transaction = realTransaction; });
};

// The same, but the database rolls the first attempt back to break a deadlock.
// Returns how many attempts there were.
const useTransactionAfterDeadlock = (t: TestContext, tx: object) => {
  let attempts = 0;
  prisma.$transaction = (async (callback: (transaction: never) => Promise<unknown>) => {
    if (++attempts === 1) throw new Prisma.PrismaClientKnownRequestError("deadlock", { code: "P2034", clientVersion: "test" });
    return callback(tx as never);
  }) as unknown as typeof prisma.$transaction;
  t.after(() => { prisma.$transaction = realTransaction; });
  return () => attempts;
};

const conflict = (message: RegExp) => ({ name: "ServiceError", status: 409, message });

describe("SCC review transition", () => {
  const reviewTx = (calls: string[], moved: number, grade: number | null, exists = true) => ({
    projectDetail: {
      updateMany: async ({ where, data }: Args) => {
        calls.push(`status ${JSON.stringify(where)} -> ${String(data?.status_id)}`);
        return { count: moved };
      },
      findUnique: async () => exists ? { id: 122 } : null,
    },
    $queryRaw: async (sql: TemplateStringsArray) => {
      calls.push(`read ${sql.join("?").replace(/\s+/g, " ").trim()}`);
      return grade === null ? [] : [{ grade }];
    },
    reviewedProject: { create: async ({ data }: Args) => { calls.push(`review ${String(data?.is_recommended)}`); return {}; } },
  });
  const lockingRead = "read SELECT grade FROM assessment WHERE project_id = ? LOCK IN SHARE MODE";

  it("moves the project from Graded to Reviewed before it writes the review", async (t) => {
    const calls: string[] = [];
    useTransaction(t, reviewTx(calls, 1, 4));
    assert.equal(await ReviewedProjectService.recordReview({ project_id: 22, is_recommended: 1 }), "Project Successfully Reviewed");
    // The project_detail row by its own id, 122, not by project_id (see ProjectStatus).
    // The grade with a locking read, after the status: a lecturer may have corrected it.
    assert.deepEqual(calls, ['status {"id":122,"status_id":2} -> 3', lockingRead, "review 1"]);
  });

  it("tries again after a deadlock", async (t) => {
    const calls: string[] = [];
    const attempts = useTransactionAfterDeadlock(t, reviewTx(calls, 1, 4));
    await ReviewedProjectService.recordReview({ project_id: 22, is_recommended: 1 });
    assert.equal(attempts(), 2);
    assert.equal(calls.at(-1), "review 1");
  });

  it("writes no review when the project isn't Graded", async (t) => {
    const calls: string[] = [];
    useTransaction(t, reviewTx(calls, 0, 4));
    await assert.rejects(ReviewedProjectService.recordReview({ project_id: 22, is_recommended: 1 }),
      conflict(/isn't waiting for an SCC review/));
    assert.equal(calls.some((call) => call.startsWith("review")), false);
  });

  it("answers 404 for a project that doesn't exist, and writes nothing", async (t) => {
    const calls: string[] = [];
    useTransaction(t, reviewTx(calls, 0, null, false));
    await assert.rejects(ReviewedProjectService.recordReview({ project_id: 22, is_recommended: 0 }),
      { name: "ServiceError", status: 404 });
    assert.deepEqual(calls, []);
  });

  it("writes no review for a grade below the SCC queue, or no grade at all", async (t) => {
    for (const grade of [3, null]) {
      const calls: string[] = [];
      useTransaction(t, reviewTx(calls, 1, grade));
      await assert.rejects(ReviewedProjectService.recordReview({ project_id: 22, is_recommended: 1 }),
        conflict(/isn't waiting for an SCC review/));
      assert.equal(calls.some((call) => call.startsWith("review")), false);
    }
  });
});

describe("Head of Program decision transition", () => {
  const decisionTx = (calls: string[], moved: number, recommended: number | null) => ({
    projectDetail: {
      findUnique: async () => ({ id: 122, major_id: 17 }),
      updateMany: async ({ where, data }: Args) => {
        calls.push(`status ${JSON.stringify(where)} -> ${String(data?.status_id)}`);
        return { count: moved };
      },
    },
    hoPMajor: { findFirst: async () => ({ id: 1 }) },
    reviewedProject: { findUnique: async () => recommended === null ? null : { is_recommended: recommended } },
    outstandingProject: { create: async ({ data }: Args) => { calls.push(`decision ${String(data?.is_outstanding)}`); return {}; } },
  });

  it("moves the project from Reviewed to Finalized before it writes the decision", async (t) => {
    const calls: string[] = [];
    useTransaction(t, decisionTx(calls, 1, 1));
    assert.equal(await OutstandingProjectService.recordDecision({ project_id: 22, is_outstanding: 0 }, 7),
      "Project Successfully Finalized");
    assert.deepEqual(calls, ['status {"id":122,"status_id":3} -> 4', "decision 0"]);
  });

  it("tries again after a deadlock", async (t) => {
    const calls: string[] = [];
    const attempts = useTransactionAfterDeadlock(t, decisionTx(calls, 1, 1));
    await OutstandingProjectService.recordDecision({ project_id: 22, is_outstanding: 1 }, 7);
    assert.equal(attempts(), 2);
    assert.equal(calls.at(-1), "decision 1");
  });

  it("writes no decision when the project isn't Reviewed", async (t) => {
    const calls: string[] = [];
    useTransaction(t, decisionTx(calls, 0, 1));
    await assert.rejects(OutstandingProjectService.recordDecision({ project_id: 22, is_outstanding: 1 }, 7),
      conflict(/isn't waiting for a Head of Program decision/));
    assert.equal(calls.some((call) => call.startsWith("decision")), false);
  });

  it("writes no decision when the SCC didn't recommend the project", async (t) => {
    for (const recommended of [0, null]) {
      const calls: string[] = [];
      useTransaction(t, decisionTx(calls, 1, recommended));
      await assert.rejects(OutstandingProjectService.recordDecision({ project_id: 22, is_outstanding: 1 }, 7),
        conflict(/isn't waiting for a Head of Program decision/));
      assert.equal(calls.some((call) => call.startsWith("decision")), false);
    }
  });
});

describe("grading transition", () => {
  const input = {
    semester_id: "sem-1",
    course_id: "COMP-1",
    class: "LA01",
    lecturer_id: "D5001",
    assessments: [{ project_id: 17, version: 1, grade: 5 }, { project_id: 18, version: 3, grade: 3, reason: "ok" }],
  };
  type Upsert = { where: { project_id: number }; create: Record<string, unknown>; update: Record<string, unknown> };
  // `counts`: what each projectDetail.updateMany reports, in order (first grades, then corrections).
  const gradingTx = (calls: string[], counts: number[], notListed = 0) => ({
    classTransaction: { findFirst: async () => ({ id: 1 }) },
    projectDetail: {
      findMany: async () => [{ id: 117 }, { id: 118 }],
      updateMany: async ({ where, data }: Args) => {
        calls.push(`status ${JSON.stringify(where)} -> ${JSON.stringify(data)}`);
        return { count: counts[calls.filter((call) => call.startsWith("status ")).length - 1] ?? 0 };
      },
      count: async ({ where }: Args) => { calls.push(`left ${JSON.stringify(where)}`); return notListed; },
    },
    assessment: { upsert: async ({ where, create, update }: Upsert) => {
      calls.push(`grade ${where.project_id}:${String(create.grade)} update ${JSON.stringify(update)}`);
      return {};
    } },
    class: { upsert: async ({ where, update }: { where: object; update: object }) => {
      calls.push(`class ${JSON.stringify(where)} update ${JSON.stringify(update)}`);
      return {};
    } },
  });

  const atVersions = '"id":{"in":[117,118]},"OR":[{"project_id":17,"version":1},{"project_id":18,"version":3}]';
  const firstGrades = `status {${atVersions},"status_id":1} -> {"status_id":2,"version":{"increment":1}}`;
  const corrections = `status {${atVersions},"status_id":2} -> {"version":{"increment":1}}`;
  const grades = ['grade 17:5 update {"grade":5,"reason":""}', 'grade 18:3 update {"grade":3,"reason":"ok"}'];
  const left = 'left {"semester_id":"sem-1","course_id":"COMP-1","class":"LA01","status_id":1}';
  // The first finalization's row is kept as it is.
  const finalized = 'class {"class_finalization_key":{"semester_id":"sem-1","course_id":"COMP-1","class":"LA01"}} update {}';

  it("moves Submitted projects of the class, at the versions the page loaded, before it saves the grades", async (t) => {
    const calls: string[] = [];
    useTransaction(t, gradingTx(calls, [2]));
    await AssessmentService.gradeClass(input, "D5001");
    // Every project was Submitted, so there is nothing to correct.
    assert.deepEqual(calls, [firstGrades, ...grades, left, finalized]);
  });

  it("corrects Graded projects at the versions the page loaded", async (t) => {
    // Only corrections isn't a finalize, so a Submitted project left out doesn't stop it.
    // A corrected grade replaces the grade and reason but keeps created_at.
    const calls: string[] = [];
    useTransaction(t, gradingTx(calls, [0, 2], 1));
    await AssessmentService.gradeClass(input, "D5001");
    assert.deepEqual(calls, [firstGrades, corrections, ...grades, finalized]);
  });

  it("refuses a finalize that also lists a Graded project, and writes no grades", async (t) => {
    // The page before Task 7.2 sent every project of the class, with 1 star for
    // those it hadn't rated. Saving those as corrections would reset them.
    const calls: string[] = [];
    useTransaction(t, gradingTx(calls, [1, 1]));
    await assert.rejects(AssessmentService.gradeClass(input, "D5001"), conflict(/Check them and try again/));
    assert.deepEqual(calls, [firstGrades]);
  });

  it("tries again after a deadlock", async (t) => {
    const calls: string[] = [];
    const attempts = useTransactionAfterDeadlock(t, gradingTx(calls, [2]));
    await AssessmentService.gradeClass(input, "D5001");
    assert.equal(attempts(), 2);
    assert.deepEqual(calls, [firstGrades, ...grades, left, finalized]);
  });

  it("writes no grades and doesn't finalize the class when a project was graded, reviewed or changed", async (t) => {
    for (const [counts, expected] of [
      [[1, 0], [firstGrades]],
      [[0, 1], [firstGrades, corrections]],
      [[0, 0], [firstGrades, corrections]],
    ] as const) {
      const calls: string[] = [];
      useTransaction(t, gradingTx(calls, [...counts]));
      await assert.rejects(AssessmentService.gradeClass(input, "D5001"), conflict(/changed or graded after the page loaded/));
      assert.deepEqual(calls, expected);
    }
  });

  it("doesn't finalize the class while a submitted project isn't in the list", async (t) => {
    const calls: string[] = [];
    useTransaction(t, gradingTx(calls, [2], 1));
    await assert.rejects(AssessmentService.gradeClass(input, "D5001"), conflict(/uploaded, changed or graded after/));
    assert.equal(calls.at(-1), left);
  });

  it("refuses an empty list, a grade outside 1-5 and a bad project id before it opens a transaction", async (t) => {
    const calls: string[] = [];
    useTransaction(t, gradingTx(calls, [2]));
    const one = input.assessments[0]!;
    for (const assessments of [
      [],
      ...[0, 6, 999, 2.5, -1, Number.NaN].map((grade) => [{ ...one, grade }]),
      ...[0, -3, 1.5, Number.NaN].map((project_id) => [{ ...one, project_id }]),
      [one, { ...one, grade: 4 }],
    ]) {
      await assert.rejects(AssessmentService.gradeClass({ ...input, assessments }, "D5001"),
        { name: "ServiceError", status: 400 }, JSON.stringify(assessments));
    }
    assert.deepEqual(calls, []);
  });

  it("answers 409 when another grading of the class saved its class row first", async (t) => {
    const tx = gradingTx([], [2]);
    tx.class.upsert = async () => {
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002", clientVersion: "test", meta: { modelName: "Class" },
      });
    };
    useTransaction(t, tx);
    await assert.rejects(AssessmentService.gradeClass(input, "D5001"), conflict(/graded after the page loaded/));
  });
});

describe("project submission", () => {
  const input = {
    lecturer_id: "D5001",
    student_leader_id: "S1",
    title: "Edited title",
    semester_id: "sem-1",
    course_id: "COMP-1",
    class: "LA01",
    github_link: "https://github.com/example/repo",
    project_link: "https://example.test",
    documentation: "doc",
    video_link: "",
    thumbnail: "thumb",
    description: "description",
    category_id: 1,
    major_id: 2,
    gallery: ["image"],
    technology_ids: [3],
    group: 4,
  };
  const roster = [
    { id: 7, student_id: "S1", student_name: "Roster S1", student_binusian_id: "B1" },
    { id: 8, student_id: "S2", student_name: "Roster S2", student_binusian_id: "B2" },
  ];

  // The class record, as the class_transaction table spells it.
  const classRecord = { semester_id: "sem-1", course_code: "COMP-1", class: "LA01", lecturer_code: "D5001" };
  // `rosterLeft`: how many reserved rows are still there to delete.
  const submitTx = (calls: string[], { existing = false, editable = true, assigned = true, rosterLeft = 2 } = {}) => {
    const record = (name: string) => async (args: Args) => {
      calls.push(name);
      return { id: 50, project_id: 50, ...args.data };
    };
    return {
      project: {
        findFirst: async () => existing ? { id: 50, projectGroups: [{ student_id: "S1" }, { student_id: "S2" }] } : null,
        create: record("project.create"),
        update: record("project.update"),
      },
      temporaryGroup: {
        findMany: async () => { calls.push("read roster"); return roster; },
        deleteMany: async ({ where }: Args) => { calls.push(`roster.deleteMany ${JSON.stringify(where)}`); return { count: rosterLeft }; },
      },
      classTransaction: { findFirst: async () => { calls.push("read lecturer"); return assigned ? classRecord : null; } },
      user: { findMany: async () => [{ student_id: "S1", name: "User S1", binusian_id: null }] },
      projectDetail: {
        updateMany: async ({ where, data }: Args) => {
          calls.push(`detail.updateMany ${JSON.stringify(where)} version ${JSON.stringify(data?.version)}`);
          return { count: editable ? 1 : 0 };
        },
        findUniqueOrThrow: async () => ({ id: 150, project_id: 50, status_id: 1, version: 2 }),
        create: record("detail.create"),
      },
      gallery: { deleteMany: record("gallery.deleteMany"), createMany: record("gallery.createMany") },
      projectTechnology: { deleteMany: record("technology.deleteMany"), createMany: record("technology.createMany") },
      projectGroup: { createMany: async ({ data }: { data: unknown }) => {
        calls.push(`group.createMany ${JSON.stringify(data)}`);
        return { count: 2 };
      } },
    };
  };
  const writes = (calls: string[]) => calls.filter((call) => !call.startsWith("read "));

  it("refuses to change a graded project and writes nothing", async (t) => {
    const calls: string[] = [];
    useTransaction(t, submitTx(calls, { existing: true, editable: false }));
    await assert.rejects(ProjectService.submitProject(input, "S1"), conflict(/already been graded/));
    assert.deepEqual(writes(calls), ['detail.updateMany {"id":150,"status_id":1} version {"increment":1}']);
  });

  it("edits a Submitted project in place, adds 1 to its version and keeps its members", async (t) => {
    const calls: string[] = [];
    useTransaction(t, submitTx(calls, { existing: true }));
    const result = await ProjectService.submitProject(input, "S1");
    assert.equal(result.newProject.id, 50);
    // Each list is replaced before the next table, in a first submit's order,
    // so the two lock the tables in the same order. The members and the
    // reserved groups aren't touched, and nothing reads the roster.
    assert.deepEqual(writes(calls), [
      'detail.updateMany {"id":150,"status_id":1} version {"increment":1}',
      "project.update",
      "gallery.deleteMany", "gallery.createMany",
      "technology.deleteMany", "technology.createMany",
    ]);
    assert.equal(calls.includes("read roster"), false);
  });

  it("tries again after a deadlock, for a first submit and a resubmit", async (t) => {
    for (const existing of [false, true]) {
      const attempts = useTransactionAfterDeadlock(t, submitTx([], { existing }));
      const result = await ProjectService.submitProject(input, "S1");
      assert.equal(result.newProject.id, 50);
      assert.equal(attempts(), 2);
    }
  });

  it("starts a new project Submitted and enabled, whatever the request says", async (t) => {
    const calls: string[] = [];
    const tx = submitTx(calls);
    const created: Record<string, unknown> = {};
    tx.project.create = async (args: Args) => { created.project = args.data; return { id: 50, project_id: 50, ...args.data }; };
    tx.projectDetail.create = async (args: Args) => { created.detail = args.data; return { id: 50, project_id: 50, ...args.data }; };
    useTransaction(t, tx);
    await ProjectService.submitProject({ ...input, status_id: 4, is_disable: 1 } as typeof input, "S1");
    assert.equal((created.project as { is_disable: number }).is_disable, 0);
    assert.equal((created.detail as { status_id: number }).status_id, 1);
    // Nothing to replace on a first submit, and a delete for a new id would only take gap locks.
    assert.deepEqual(writes(calls).filter((call) => call.includes(".deleteMany")), ['roster.deleteMany {"id":{"in":[7,8]}}']);
  });

  it("saves the reserved group as the members, whatever the request lists", async (t) => {
    const calls: string[] = [];
    useTransaction(t, submitTx(calls));
    await ProjectService.submitProject({ ...input, group_members: ["S1", "OUTSIDER", "GHOST"] } as typeof input, "S1");
    // Names come from the user table first, then from the reserved group.
    assert.deepEqual(writes(calls).filter((call) => call.startsWith("group.")), [
      `group.createMany ${JSON.stringify([
        { project_id: 50, student_id: "S1", student_name: "User S1", student_binusian_id: "B1" },
        { project_id: 50, student_id: "S2", student_name: "Roster S2", student_binusian_id: "B2" },
      ])}`,
    ]);
  });

  it("refuses a student outside the group and a lecturer who doesn't teach the class, and writes nothing", async (t) => {
    for (const existing of [false, true]) {
      const outsider = [] as string[];
      useTransaction(t, submitTx(outsider, { existing }));
      await assert.rejects(ProjectService.submitProject({ ...input, student_leader_id: "S9" }, "S9"),
        conflict(/not a member of this group/));
      assert.deepEqual(writes(outsider), []);

      const unassigned = [] as string[];
      useTransaction(t, submitTx(unassigned, { existing, assigned: false }));
      await assert.rejects(ProjectService.submitProject(input, "S1"),
        { name: "ServiceError", status: 400, message: /lecturer must be assigned to this class/ });
      assert.deepEqual(writes(unassigned), []);
    }
  });

  it("refuses a first submit when a member deleted the reserved group after it was read", async (t) => {
    const calls: string[] = [];
    useTransaction(t, submitTx(calls, { rosterLeft: 0 }));
    await assert.rejects(ProjectService.submitProject(input, "S1"), conflict(/group changed while you were uploading/));
    // The delete is the last write, so the error rolls back everything before it.
    assert.equal(writes(calls).at(-1), 'roster.deleteMany {"id":{"in":[7,8]}}');
  });

  it("saves the class record's spelling of the lecturer, semester, course and class", async (t) => {
    const respelled = { ...input, lecturer_id: "d5001 ", semester_id: "SEM-1", course_id: "comp-1", class: "la01 " };
    const created: Record<string, Args["data"]> = {};
    const tx = submitTx([]);
    tx.project.create = async (args: Args) => { created.project = args.data; return { id: 50, project_id: 50, ...args.data }; };
    tx.projectDetail.create = async (args: Args) => { created.detail = args.data; return { id: 50, project_id: 50, ...args.data }; };
    useTransaction(t, tx);
    await ProjectService.submitProject(respelled, "S1");
    assert.equal(created.project?.lecturer_id, "D5001");
    assert.deepEqual(
      [created.detail?.semester_id, created.detail?.course_id, created.detail?.class],
      ["sem-1", "COMP-1", "LA01"],
    );

    // A resubmit with another spelling puts the record's spelling back.
    const edit = submitTx([], { existing: true });
    edit.project.update = async (args: Args) => { created.update = args.data; return { id: 50, project_id: 50, ...args.data }; };
    useTransaction(t, edit);
    await ProjectService.submitProject(respelled, "S1");
    assert.equal(created.update?.lecturer_id, "D5001");
  });

  it("keeps the request's spelling of a value whose class record spelling doesn't fit project_detail", async (t) => {
    // The database ignores combining accents and treats trailing spaces as
    // padding, so the record matches the request, but at 101 and 22
    // characters its semester and class don't fit the 100- and 20-character
    // columns.
    const respelled = { ...input, lecturer_id: "d5001", semester_id: "SEM-1", course_id: "comp-1", class: "la01" };
    const created: Record<string, Args["data"]> = {};
    const tx = submitTx([]);
    tx.classTransaction.findFirst = async () =>
      ({ ...classRecord, semester_id: `sem-1${" ".repeat(96)}`, class: `L${"\u0301".repeat(18)}A01` });
    tx.project.create = async (args: Args) => { created.project = args.data; return { id: 50, project_id: 50, ...args.data }; };
    tx.projectDetail.create = async (args: Args) => { created.detail = args.data; return { id: 50, project_id: 50, ...args.data }; };
    useTransaction(t, tx);
    await ProjectService.submitProject(respelled, "S1");
    assert.equal(created.project?.lecturer_id, "D5001");
    assert.deepEqual(
      [created.detail?.semester_id, created.detail?.course_id, created.detail?.class],
      ["SEM-1", "COMP-1", "la01"],
    );
  });
});

describe("workflow handlers' errors", () => {
  // What a database error's message holds: the query, a server file path and line.
  const databaseText = "Invalid `prisma.assessment.createMany()` invocation in C:\\app\\api\\services\\assessment\\assessmentService.ts:84:37";
  // Mounts one handler as the app does, behind the central error handler.
  const serve = (handler: RequestHandler, locals: Record<string, unknown>) => {
    const app = express();
    app.use(express.json());
    app.post("/", (_req, res, next) => { Object.assign(res.locals, locals); next(); }, handler);
    app.use(errorHandler);
    return app;
  };
  const grading = {
    handler: AssessmentHandler.gradeClass as RequestHandler,
    locals: { authPayload: { nim: "D5001" } },
    body: {
      semester_id: "sem-1", course_id: "COMP-1", class: "LA01", lecturer_id: "D5001",
      assessments: [{ project_id: "1", version: 1, grade: 5 }],
    },
  };
  const review = {
    handler: ReviewedProjectHandler.recordReview as RequestHandler, locals: {}, body: { project_id: 1, is_recommended: 1 },
  };
  const decision = {
    handler: OutstandingProjectHandler.recordDecision as RequestHandler,
    locals: { authUser: { id: 1 } },
    body: { project_id: 1, is_outstanding: 1 },
  };
  type Route = { handler: RequestHandler; locals: Record<string, unknown>; body: object };
  // Logs the error and sends only a generic 500.
  const expectHidden = async (t: TestContext, route: Route) => {
    const logged = t.mock.method(console, "error", () => {});
    const response = await request(serve(route.handler, route.locals)).post("/").send(route.body);
    assert.equal(response.status, 500);
    assert.equal(response.body.errors, "Internal server error");
    assert.doesNotMatch(JSON.stringify(response.body), /prisma|assessmentService/);
    assert.match(String(logged.mock.calls[0]?.arguments[0]), /assessmentService\.ts:84:37/);
  };

  it("hides an unexpected error in grading", async (t) => {
    t.mock.method(AssessmentService, "gradeClass", async () => { throw new Error(databaseText); });
    await expectHidden(t, grading);
  });

  it("hides an unexpected error in an SCC review", async (t) => {
    t.mock.method(ReviewedProjectService, "recordReview", async () => { throw new Error(databaseText); });
    await expectHidden(t, review);
  });

  it("hides an unexpected error in a HoP decision", async (t) => {
    t.mock.method(OutstandingProjectService, "recordDecision", async () => { throw new Error(databaseText); });
    await expectHidden(t, decision);
  });

  it("still sends a ServiceError's own message and status", async (t) => {
    t.mock.method(ReviewedProjectService, "recordReview", async () => {
      throw new ServiceError("This project isn't waiting for an SCC review.", 409);
    });
    const response = await request(serve(review.handler, review.locals)).post("/").send(review.body);
    assert.equal(response.status, 409);
    assert.equal(response.body.errors, "This project isn't waiting for an SCC review.");
  });

  it("refuses a grading reason over 4000 characters before grading", async (t) => {
    const graded = t.mock.method(AssessmentService, "gradeClass", async () => ({}));
    const body = { ...grading.body, assessments: [{ ...grading.body.assessments[0], reason: "x".repeat(4001) }] };
    const response = await request(serve(grading.handler, grading.locals)).post("/").send(body);
    assert.equal(response.status, 400);
    assert.equal(graded.mock.callCount(), 0);
  });

  it("refuses a grade outside 1-5, a project id that isn't a positive integer and an empty list before grading", async (t) => {
    const graded = t.mock.method(AssessmentService, "gradeClass", async () => ({}));
    const app = serve(grading.handler, grading.locals);
    const one = grading.body.assessments[0]!;
    const invalid = [
      [],
      ...[0, 6, 999, 2.5, -1, "5", null].map((grade) => [{ ...one, grade }]),
      ...["abc", "", "0", "-1", "1.5", "1e3", " 7", "0x10", 0, -1, 1.5, true, null, "9007199254740993"]
        .map((project_id) => [{ ...one, project_id }]),
    ];
    for (const assessments of invalid) {
      const response = await request(app).post("/").send({ ...grading.body, assessments });
      assert.equal(response.status, 400, `${JSON.stringify(assessments)}: ${JSON.stringify(response.body)}`);
    }
    const missing = await request(app).post("/").send({ ...grading.body, assessments: undefined });
    assert.equal(missing.status, 400);
    assert.equal(graded.mock.callCount(), 0);

    // The page sends the id as a string of digits; a number works too.
    for (const [project_id, grade] of [["17", 1], [17, 5]] as const) {
      const response = await request(app).post("/").send({ ...grading.body, assessments: [{ ...one, project_id, grade }] });
      assert.equal(response.status, 200, JSON.stringify(response.body));
    }
    assert.deepEqual(graded.mock.calls.map((call) => call.arguments[0]!.assessments[0]),
      [{ project_id: 17, version: 1, grade: 1 }, { project_id: 17, version: 1, grade: 5 }]);
  });

  it("refuses an upload whose semester, course or class is longer than project_detail's column", async (t) => {
    const submitted = t.mock.method(ProjectService, "submitProject", async () => ({}));
    const app = serve(ProjectHandler.submitProject as RequestHandler, { authPayload: { nim: "S1" } });
    const upload = {
      lecturer_id: "D5001", student_leader_id: "S1", title: "title", semester_id: "sem-1", course_id: "COMP-1", class: "LA01",
      github_link: "", project_link: "", documentation: "", video_link: "", thumbnail: "", description: "",
      category_id: 1, major_id: 2, gallery: [], technology_ids: [], group: 4,
    };
    for (const [field, limit] of [["semester_id", 100], ["course_id", 50], ["class", 20]] as const) {
      const tooLong = await request(app).post("/").send({ ...upload, [field]: "x".repeat(limit + 1) });
      assert.equal(tooLong.status, 400, `${field}: ${JSON.stringify(tooLong.body)}`);
      const longest = await request(app).post("/").send({ ...upload, [field]: "x".repeat(limit) });
      assert.equal(longest.status, 200, `${field}: ${JSON.stringify(longest.body)}`);
    }
    assert.equal(submitted.mock.callCount(), 3);
  });
});
