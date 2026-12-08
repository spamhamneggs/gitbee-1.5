// Group creation rules that don't need a database: duplicate members, the next
// group number, and retrying after a lost race (AR-06).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";

const { prisma } = await import("../api/prisma/client.js");
const { Prisma } = await import("../api/prisma/generated/prisma/client.js");
const { default: GroupService, nextGroupNumber } = await import("../api/services/group/groupService.js");
const { default: StudentService, findRepeatedIds } = await import("../api/services/student/studentService.js");
const { ServiceError } = await import("../api/utils/response/response.js");

const classRef = { semester_id: "semester", course_id: "COMP6100001", class: "LA01" };
const member = { student_id: "2701000001", student_name: "Ayu", student_binusian_id: "BN001" };

// Replaces one method for the duration of `run`.
async function withStub<T extends object>(target: T, key: keyof T, value: unknown, run: () => Promise<void>) {
  const object = target as Record<keyof T, unknown>;
  const original = object[key];
  object[key] = value;
  try {
    await run();
  } finally {
    object[key] = original;
  }
}

const knownError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(`simulated ${code}`, { code, clientVersion: "test" });

// A transaction client whose member check finds `existingMember` and whose
// group numbers top out at `temporaryMax` / `projectMax`.
const fakeTx = ({ existingMember = false, temporaryMax = null as number | null, projectMax = null as number | null }) => ({
  temporaryGroup: {
    findFirst: async () => (existingMember ? { id: 1 } : null),
    aggregate: async () => ({ _max: { group: temporaryMax } }),
    create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 10, ...data }),
  },
  project: { findFirst: async () => null },
  projectDetail: { aggregate: async () => ({ _max: { group: projectMax } }) },
});

const enrolled = async () => ({ members: [member], notEnrolled: [] as string[] });

describe("findRepeatedIds", () => {
  it("reports IDs listed more than once, ignoring case and surrounding spaces", () => {
    assert.deepEqual(findRepeatedIds(["ab-1", "2701000001", " AB-1 ", "2701000002"]), ["ab-1"]);
  });
  it("ignores blank member slots", () => {
    assert.deepEqual(findRepeatedIds(["", " ", "2701000001", ""]), []);
  });
});

describe("nextGroupNumber", () => {
  it("is one past the highest number from either source", () => {
    assert.equal(nextGroupNumber(2, 5), 6);
    assert.equal(nextGroupNumber(7, 3), 8);
  });
  it("does not refill gaps, so a duplicated or missing number can't be handed out again", () => {
    // AR-06's replicas: temp [] + project [1,2,2,3] and temp [1,2] + project [1].
    assert.equal(nextGroupNumber(null, 3), 4);
    assert.equal(nextGroupNumber(2, 1), 3);
  });
  it("starts at 1 in an empty class", () => {
    assert.equal(nextGroupNumber(null, null), 1);
  });
});

describe("GroupService.createGroup", () => {
  it("rejects a member listed twice before touching the database", async () => {
    let resolved = false;
    await withStub(StudentService, "resolveClassMembers", async () => { resolved = true; return enrolled(); }, async () => {
      await assert.rejects(
        GroupService.createGroup(classRef, ["2701000001", "", "2701000001 "]),
        (error: unknown) => error instanceof ServiceError && error.status === 400
          && error.message === "Listed more than once: 2701000001",
      );
    });
    assert.equal(resolved, false);
  });

  it("numbers the group one past the highest waiting or submitted group", async () => {
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) =>
        run(fakeTx({ temporaryMax: 2, projectMax: 5 })), async () => {
        const rows = await GroupService.createGroup(classRef, [member.student_id]);
        assert.deepEqual(rows.map((row) => row.group), [6]);
      }));
  });

  it("retries after a unique-key conflict and then reports the member as taken", async () => {
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => {
        calls++;
        if (calls === 1) throw knownError("P2002");
        return run(fakeTx({ existingMember: true }));
      }, async () => {
        await assert.rejects(
          GroupService.createGroup(classRef, [member.student_id]),
          (error: unknown) => error instanceof ServiceError && error.status === 400
            && error.message === "One Of The Group Members Has Already Created A Group",
        );
      }));
    assert.equal(calls, 2);
  });

  it("retries after a serialization conflict and saves the group", async () => {
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => {
        calls++;
        if (calls === 1) throw knownError("P2034");
        return run(fakeTx({ temporaryMax: 1 }));
      }, async () => {
        const rows = await GroupService.createGroup(classRef, [member.student_id]);
        assert.deepEqual(rows.map((row) => row.group), [2]);
      }));
    assert.equal(calls, 2);
  });

  it("gives up with 409 when every attempt loses a race", async () => {
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async () => {
        calls++;
        throw knownError(calls % 2 ? "P2002" : "P2034");
      }, async () => {
        await assert.rejects(
          GroupService.createGroup(classRef, [member.student_id]),
          (error: unknown) => error instanceof ServiceError && error.status === 409,
        );
      }));
    assert.equal(calls, 5);
  });

  it("does not retry other database errors", async () => {
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async () => { calls++; throw knownError("P2003"); }, async () => {
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id]), { code: "P2003" });
      }));
    assert.equal(calls, 1);
  });
});
