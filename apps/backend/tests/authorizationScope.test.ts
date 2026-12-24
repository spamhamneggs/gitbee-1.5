import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
const { prisma } = await import("../api/prisma/client.js");
const { default: ClassService } = await import("../api/services/class/classService.js");
const { default: GroupService } = await import("../api/services/group/groupService.js");
const { default: OutstandingProjectService } = await import("../api/services/outstandingProject/outstandingProjectService.js");
const { default: ProjectService } = await import("../api/services/project/projectService.js");
const { default: ProjectDashboardService } = await import("../api/services/project/projectDashboardService.js");
const { default: ReviewedProjectService } = await import("../api/services/reviewedProject/reviewedProjectService.js");

const originalTransaction = prisma.$transaction;
after(async () => {
  prisma.$transaction = originalTransaction;
  await prisma.$disconnect();
});

const mockTransaction = (t: import("node:test").TestContext, tx: object) => {
  const original = prisma.$transaction;
  prisma.$transaction = (async (callback: (transaction: never) => Promise<unknown>) =>
    callback(tx as never)) as typeof prisma.$transaction;
  t.after(() => { prisma.$transaction = original; });
};

const replaceMethod = (
  t: import("node:test").TestContext,
  target: object,
  methodName: string,
  replacement: unknown,
) => {
  const methods = target as Record<string, unknown>;
  const original = methods[methodName];
  methods[methodName] = replacement;
  t.after(() => { methods[methodName] = original; });
};

describe("resource-level authorization boundaries", () => {
  it("only returns enabled, graded projects from the public detail lookup", async (t) => {
    replaceMethod(t, prisma.project, "findMany", async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, {
        id: 17,
        is_disable: 0,
        assessment: { isNot: null },
      });
      return [];
    });

    assert.deepEqual(await ProjectService.getProjectDetail(17), []);
  });

  it("allows Admin detail reads to include disabled and ungraded projects", async (t) => {
    replaceMethod(t, prisma.project, "findMany", async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { id: 17 });
      return [{
        id: 17,
        is_disable: 1,
        assessment: null,
        projectGroups: [],
        galleries: [],
        projectTechnologies: [],
      }];
    });

    const projects = await ProjectService.getAdminProjectDetail(17);
    assert.equal(projects[0]?.is_disable, 1);
    assert.equal(projects[0]?.assessment, null);
  });

  it("does not return lecturer class data without a matching class assignment", async (t) => {
    replaceMethod(t, prisma.classTransaction, "findFirst", async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, {
        semester_id: "sem-1",
        course_code: "COMP-1",
        class: "LA01",
        lecturer_code: "D5001",
      });
      return null;
    });

    await assert.rejects(ProjectService.listLecturerClassProjects({
      semester_id: "sem-1", course_id: "COMP-1", class: "LA01",
    }, "D5001"), /not assigned to this class/);
  });

  it("does not list a class roster to a student who is not enrolled", async (t) => {
    replaceMethod(t, prisma.studentListTransaction, "findFirst", async () => null);

    await assert.rejects(ClassService.listClassStudents({
      semester_id: "sem-1", course_id: "COMP-1", class: "LA01",
    }, "STUDENT-1"), /not enrolled in this class/);
  });

  it("restricts HoP dashboards to an assigned major", async (t) => {
    replaceMethod(t, prisma.hoPMajor, "findFirst", async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { user_id: 7, major_id: 17 });
      return null;
    });

    await assert.rejects(ProjectDashboardService.getHopDashboard({
      list: "not reviewed", major_id: "17", semester_id: "sem-1", page: 1, pageSize: 20,
    }, 7), /not assigned to this major/);
  });

  it("returns only majors assigned to the HoP account", async (t) => {
    replaceMethod(t, prisma.hoPMajor, "findMany", async ({ where, select }: {
      where: unknown;
      select: unknown;
    }) => {
      assert.deepEqual(where, { user_id: 7 });
      assert.deepEqual(select, { major: { select: { id: true, name: true } } });
      return [
        { major: { id: 17, name: "Assigned Major" } },
        { major: { id: 23, name: "Another Assigned Major" } },
      ];
    });

    assert.deepEqual(await ProjectDashboardService.getHopMajors(7), [
      { id: 17, name: "Assigned Major" },
      { id: 23, name: "Another Assigned Major" },
    ]);
  });

  it("does not finalize an unassigned major's project", async (t) => {
    const writes: string[] = [];
    mockTransaction(t, {
      projectDetail: {
        findUnique: async () => ({ major_id: 17 }),
        updateMany: async () => { writes.push("project"); return { count: 1 }; },
      },
      hoPMajor: { findFirst: async () => null },
      outstandingProject: { create: async () => { writes.push("decision"); return {}; } },
    });

    await assert.rejects(OutstandingProjectService.recordDecision({
      project_id: 22, is_outstanding: 1,
    }, 7), /not assigned to this major/);
    assert.deepEqual(writes, []);
  });

  it("does not delete a group when the lecturer is not assigned to its class", async (t) => {
    let deleteCalled = false;
    mockTransaction(t, {
      classTransaction: { findFirst: async () => null },
      temporaryGroup: { deleteMany: async () => { deleteCalled = true; return { count: 0 }; } },
    });

    await assert.rejects(GroupService.deleteGroup({
      semester_id: "sem-1", course_id: "COMP-1", class: "LA01",
    }, 1, undefined, "D5001"), /not assigned to this class/);
    assert.equal(deleteCalled, false);
  });

  it("fails closed if a group deletion has no authenticated actor", () => {
    assert.throws(() => GroupService.deleteGroup({
      semester_id: "sem-1", course_id: "COMP-1", class: "LA01",
    }, 1), /Unauthorized/);
  });

  it("rejects malformed SCC, HoP and visibility decisions before any database write", async () => {
    await assert.rejects(ReviewedProjectService.recordReview({
      project_id: 22, is_recommended: 2,
    }), /Invalid review decision/);
    await assert.rejects(OutstandingProjectService.recordDecision({
      project_id: 22, is_outstanding: 2,
    }, 7), /Invalid outstanding decision/);
    for (const [projectId, isDisable] of [[22, 2], [22, 0.5], [0, 1]] as const) {
      // The whole message: a Prisma error quotes the code around the query, so a pattern could match that.
      await assert.rejects(ProjectService.setProjectVisibility(projectId, isDisable), { message: "Invalid project visibility" });
    }
  });
});
