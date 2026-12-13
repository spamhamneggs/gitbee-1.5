// Group creation rules that don't need a database: duplicate members, the next
// group number, and retrying after a lost race (AR-06).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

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

// A transaction client whose counter row holds `lastGroup`, whose member check
// finds `existingMember` and whose group numbers top out at `temporaryMax` /
// `projectMax`. `savedCounter` records what the counter is set to.
const fakeTx = ({
  lastGroup = 0, existingMember = false, temporaryMax = null as number | null, projectMax = null as number | null,
  savedCounter = [] as number[],
}) => ({
  $queryRaw: async () => [{ last_group: lastGroup }],
  classGroupCounter: {
    update: async ({ data }: { data: { last_group: number } }) => { savedCounter.push(data.last_group); return data; },
  },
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
  it("is one past the highest number from any source", () => {
    assert.equal(nextGroupNumber(0, 2, 5), 6);
    assert.equal(nextGroupNumber(0, 7, 3), 8);
    assert.equal(nextGroupNumber(9, 2, 5), 10);
  });
  it("does not refill gaps, so a duplicated or missing number can't be handed out again", () => {
    // AR-06's replicas: temp [] + project [1,2,2,3] and temp [1,2] + project [1].
    assert.equal(nextGroupNumber(0, null, 3), 4);
    assert.equal(nextGroupNumber(0, 2, 1), 3);
  });
  it("starts at 1 in an empty class", () => {
    assert.equal(nextGroupNumber(0, null, null), 1);
  });
});

describe("GroupService.createGroup", () => {
  // The counter row is inserted outside the transaction; keep it off the database.
  const counterInserts: { sql: string; values: unknown[] }[] = [];
  const client = prisma as unknown as Record<string, unknown>;
  const originalExecuteRaw = client.$executeRaw;
  before(() => {
    client.$executeRaw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      counterInserts.push({ sql: strings.join("?").replace(/\s+/g, " ").trim(), values });
      return 1;
    };
  });
  after(() => {
    client.$executeRaw = originalExecuteRaw;
  });

  it("creates the class's counter row if missing, without INSERT IGNORE", async () => {
    counterInserts.length = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(fakeTx({})), async () => {
        await GroupService.createGroup(classRef, [member.student_id]);
      }));
    assert.equal(counterInserts.length, 1);
    const [insert] = counterInserts;
    // INSERT IGNORE would turn a too-long value into a truncated row and a warning.
    assert.doesNotMatch(insert!.sql, /IGNORE/i);
    assert.match(insert!.sql, /^INSERT INTO class_group_counter .* ON DUPLICATE KEY UPDATE last_group = last_group$/);
    assert.deepEqual(insert!.values, [classRef.semester_id, classRef.course_id, classRef.class]);
  });

  it("waits up to 10 s for a pool connection, at Read Committed", async () => {
    let options: unknown;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown, opts: unknown) => {
        options = opts;
        return run(fakeTx({}));
      }, async () => {
        await GroupService.createGroup(classRef, [member.student_id]);
      }));
    assert.deepEqual(options, { isolationLevel: "ReadCommitted", maxWait: 10_000 });
  });

  it("answers 409, without retrying, when no pool connection frees up (P2028)", async () => {
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async () => { calls++; throw knownError("P2028"); }, async () => {
        await assert.rejects(
          GroupService.createGroup(classRef, [member.student_id]),
          (error: unknown) => error instanceof ServiceError && error.status === 409
            && error.message === "Another group is being created. Please try again.",
        );
      }));
    assert.equal(calls, 1);
  });

  it("checks waiting groups before projects, and skips the project read when a member is waiting", async () => {
    const reads: string[] = [];
    const tx = fakeTx({ existingMember: true });
    const ordered = {
      ...tx,
      temporaryGroup: { ...tx.temporaryGroup, findFirst: async () => { reads.push("temporary_group"); return { id: 1 }; } },
      project: { findFirst: async () => { reads.push("project"); return null; } },
    };
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(ordered), async () => {
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id]), ServiceError);
      }));
    assert.deepEqual(reads, ["temporary_group"]);

    reads.length = 0;
    // The temporary_group read finishes a little later, so a project read
    // started alongside it (e.g. in Promise.all) would be caught.
    ordered.temporaryGroup.findFirst = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      reads.push("temporary_group");
      return null as never;
    };
    ordered.project.findFirst = async () => {
      reads.push(reads.includes("temporary_group") ? "project" : "project-before-temporary_group");
      return { id: 2 } as never;
    };
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(ordered), async () => {
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id]), ServiceError);
      }));
    assert.deepEqual(reads, ["temporary_group", "project"]);
  });

  it("numbers past a deleted group's number and moves the counter to the new number", async () => {
    const savedCounter: number[] = [];
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) =>
        run(fakeTx({ lastGroup: 4, temporaryMax: 2, savedCounter })), async () => {
        const rows = await GroupService.createGroup(classRef, [member.student_id]);
        assert.deepEqual(rows.map((row) => row.group), [5]);
      }));
    assert.deepEqual(savedCounter, [5]);
  });

  it("does not move the counter when a member is already taken", async () => {
    const savedCounter: number[] = [];
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) =>
        run(fakeTx({ existingMember: true, savedCounter })), async () => {
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id]), ServiceError);
      }));
    assert.deepEqual(savedCounter, []);
  });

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
