import assert from "node:assert/strict";
import { after, describe, it, type TestContext } from "node:test";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
const { prisma } = await import("../api/prisma/client.js");
const { default: GroupService } = await import("../api/services/group/groupService.js");

after(async () => {
  await prisma.$disconnect();
});

const classRef = { semester_id: "sem-1", course_id: "COMP-1", class: "LA01" };
const realTransaction = prisma.$transaction;
const useTransaction = (t: TestContext, tx: object) => {
  prisma.$transaction = (async (callback: (transaction: never) => Promise<unknown>) =>
    callback(tx as never)) as unknown as typeof prisma.$transaction;
  t.after(() => { prisma.$transaction = realTransaction; });
};
/** How many projects the group has when read after a delete that lost a race. */
const useProjectCount = (t: TestContext, count: number) => {
  const details = prisma.projectDetail as unknown as Record<string, unknown>;
  const original = details.count;
  details.count = async () => count;
  t.after(() => { details.count = original; });
};

/**
 * A group of two reserved rows, of which `left` are still there when the
 * delete runs: an upload or another delete that commits in between takes the rest.
 */
const groupTx = (left: number, deletes: unknown[] = []) => ({
  classTransaction: { findFirst: async () => ({ id: 1 }) },
  temporaryGroup: {
    findMany: async () => [{ id: 7, student_id: "S1" }, { id: 8, student_id: "S2" }],
    deleteMany: async ({ where }: { where: unknown }) => { deletes.push(where); return { count: left }; },
  },
});
const uploaded = { name: "ServiceError", status: 409, message: /uploaded while you were deleting the group/ };

/**
 * A group with no rows left when the delete reads it. `project` is what the
 * lookup of the group's project finds, and `lookups` records its filters.
 */
const emptyGroupTx = (project: { id: number } | null, lookups: unknown[] = []) => ({
  classTransaction: { findFirst: async () => ({ id: 1 }) },
  temporaryGroup: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
  project: { findFirst: async ({ where }: { where: unknown }) => { lookups.push(where); return project; } },
});
const alreadyUploaded = { name: "ServiceError", status: 409, message: /already uploaded its project/ };

describe("group deletion", () => {
  it("deletes a student's own group by its rows' ids", async (t) => {
    const deletes: unknown[] = [];
    useTransaction(t, groupTx(2, deletes));
    assert.deepEqual(await GroupService.deleteGroup(classRef, 1, "s1 "), { count: 2 });
    assert.deepEqual(deletes, [{ id: { in: [7, 8] } }]);
  });

  it("deletes a group in the lecturer's class by its rows' ids", async (t) => {
    const deletes: unknown[] = [];
    useTransaction(t, groupTx(2, deletes));
    assert.deepEqual(await GroupService.deleteGroup(classRef, 1, undefined, "D5001"), { count: 2 });
    assert.deepEqual(deletes, [{ id: { in: [7, 8] } }]);
  });

  it("reports a conflict, not success, when the group's upload took its rows first", async (t) => {
    useProjectCount(t, 1);
    for (const left of [0, 1]) {
      useTransaction(t, groupTx(left));
      await assert.rejects(GroupService.deleteGroup(classRef, 1, "S1"), uploaded);
      await assert.rejects(GroupService.deleteGroup(classRef, 1, undefined, "D5001"), uploaded);
    }
  });

  it("reports nothing deleted, not a conflict, when another delete took the rows first", async (t) => {
    useProjectCount(t, 0);
    useTransaction(t, groupTx(0));
    assert.deepEqual(await GroupService.deleteGroup(classRef, 1, "S1"), { count: 0 });
    assert.deepEqual(await GroupService.deleteGroup(classRef, 1, undefined, "D5001"), { count: 0 });
  });

  it("passes other errors through", async (t) => {
    useTransaction(t, { temporaryGroup: { findMany: async () => { throw new Error("connection lost"); } } });
    await assert.rejects(GroupService.deleteGroup(classRef, 1, "S1"), /connection lost/);
  });

  it("lets the lecturer delete a group that has no rows and no project", async (t) => {
    useTransaction(t, emptyGroupTx(null));
    assert.deepEqual(await GroupService.deleteGroup(classRef, 1, undefined, "D5001"), { count: 0 });
  });

  it("tells the lecturer, instead of reporting a delete, when the group already uploaded its project", async (t) => {
    const lookups: unknown[] = [];
    useTransaction(t, emptyGroupTx({ id: 3 }, lookups));
    await assert.rejects(GroupService.deleteGroup(classRef, 1, undefined, "D5001"), alreadyUploaded);
    assert.deepEqual(lookups, [{ projectDetail: { ...classRef, group: 1 } }]);
  });

  it("tells a member, instead of refusing them, when their group already uploaded its project", async (t) => {
    const lookups: unknown[] = [];
    useTransaction(t, emptyGroupTx({ id: 3 }, lookups));
    await assert.rejects(GroupService.deleteGroup(classRef, 1, "S1"), alreadyUploaded);
    // Only a project the student is a member of counts.
    assert.deepEqual(lookups, [{ projectDetail: { ...classRef, group: 1 }, projectGroups: { some: { student_id: "S1" } } }]);
  });

  it("still refuses a student when the group has no rows and no project of theirs", async (t) => {
    useTransaction(t, emptyGroupTx(null));
    await assert.rejects(GroupService.deleteGroup(classRef, 1, "S9"),
      { name: "ServiceError", status: 403, message: "You can only delete your own group" });
  });

  it("refuses a student outside a waiting group without looking for a project", async (t) => {
    const lookups: unknown[] = [];
    useTransaction(t, { ...groupTx(2), project: emptyGroupTx(null, lookups).project });
    await assert.rejects(GroupService.deleteGroup(classRef, 1, "S9"), { name: "ServiceError", status: 403 });
    assert.deepEqual(lookups, []);
  });
});
