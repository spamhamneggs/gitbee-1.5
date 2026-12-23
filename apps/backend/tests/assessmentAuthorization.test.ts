import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
const { prisma } = await import("../api/prisma/client.js");
const { default: AssessmentService } = await import("../api/services/assessment/assessmentService.js");

const originalTransaction = prisma.$transaction;
after(async () => {
  prisma.$transaction = originalTransaction;
  await prisma.$disconnect();
});

const input = {
  semester_id: "semester-1",
  course_id: "COMP-1",
  class: "LA01",
  lecturer_id: "client-controlled-id",
  assessments: [{ project_id: "17", version: 1, grade: 85 }],
};

const mockTransaction = (
  t: import("node:test").TestContext,
  assignmentFound: boolean,
  projectIds: number[],
) => {
  const writes: string[] = [];
  const tx = {
    classTransaction: { findFirst: async () => assignmentFound ? { id: 1 } : null },
    projectDetail: {
      findMany: async () => projectIds.map((id) => ({ id })),
      updateMany: async () => { writes.push("project"); return { count: projectIds.length }; },
      count: async () => 0,
    },
    assessment: { createMany: async () => { writes.push("assessment"); return { count: projectIds.length }; } },
    class: { create: async ({ data }: { data: Record<string, unknown> }) => {
      writes.push(`class:${String(data.lecturer_id)}`);
      return {};
    } },
  };
  const originalTransaction = prisma.$transaction;
  prisma.$transaction = (async (callback: (transaction: never) => Promise<unknown>) =>
    callback(tx as never)) as typeof prisma.$transaction;
  t.after(() => { prisma.$transaction = originalTransaction; });
  return writes;
};

describe("assessment authorization", () => {
  it("does not write grades when the authenticated lecturer is not assigned to the class", async (t) => {
    const writes = mockTransaction(t, false, [17]);
    await assert.rejects(
      AssessmentService.gradeClass(input, "D5001"),
      /not assigned to this class/,
    );
    assert.deepEqual(writes, []);
  });

  it("does not grade projects outside the assigned class", async (t) => {
    const writes = mockTransaction(t, true, []);
    await assert.rejects(
      AssessmentService.gradeClass(input, "D5001"),
      /Every assessed project must belong to this class/,
    );
    assert.deepEqual(writes, []);
  });

  it("uses the authenticated lecturer identity for class finalization", async (t) => {
    const writes = mockTransaction(t, true, [17]);
    await AssessmentService.gradeClass(input, "D5001");
    assert.deepEqual(writes, ["project", "assessment", "class:D5001"]);
  });
});
