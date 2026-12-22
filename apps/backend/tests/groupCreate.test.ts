// Group creation rules that don't need a database: duplicate members, the next
// group number, and retrying after a lost race (AR-06).
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";

const { prisma } = await import("../api/prisma/client.js");
const { Prisma } = await import("../api/prisma/generated/prisma/client.js");
const { default: GroupService, isPoolTimeout, nextGroupNumber, withClassTurn } =
  await import("../api/services/group/groupService.js");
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

/** Keeps only the fields a Prisma `select` asks for, as Prisma does. */
const pick = (row: Record<string, unknown>, select?: Record<string, boolean>) =>
  select ? Object.fromEntries(Object.entries(row).filter(([key]) => select[key])) : row;
const sqlText = (strings: TemplateStringsArray) => strings.join("?").replace(/\s+/g, " ").trim();

// A transaction client whose counter row holds `lastGroup`, whose member check
// finds `existingMember` and whose group numbers top out at `temporaryMax` /
// `projectMax`. `savedCounter` records what the counter is set to,
// `counterUpdates` which row each update targets, `locks` the locking query
// and `created` the rows saved.
const fakeTx = ({
  lastGroup = 0, existingMember = false, temporaryMax = null as number | null, projectMax = null as number | null,
  savedCounter = [] as number[], counterUpdates = [] as unknown[],
  locks = [] as { sql: string; values: unknown[] }[], created = [] as Record<string, unknown>[],
}) => ({
  $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
    locks.push({ sql: sqlText(strings), values });
    return [{ last_group: lastGroup }];
  },
  classGroupCounter: {
    update: async ({ where, data }: { where: unknown; data: { last_group: number } }) => {
      counterUpdates.push(where);
      savedCounter.push(data.last_group);
      return data;
    },
  },
  temporaryGroup: {
    findFirst: async () => (existingMember ? { id: 1 } : null),
    aggregate: async () => ({ _max: { group: temporaryMax } }),
    create: async ({ data, select }: { data: Record<string, unknown>; select?: Record<string, boolean> }) => {
      created.push(data);
      return pick({ id: 10, ...data }, select);
    },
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
  // The class key each plain read of the counter row looks up.
  const counterReads: unknown[] = [];
  const client = prisma as unknown as Record<string, unknown>;
  const counterModel = prisma.classGroupCounter as unknown as Record<string, unknown>;
  const originalExecuteRaw = client.$executeRaw;
  const originalFindUnique = counterModel.findUnique;
  // The class's counter row as the plain reads see it: missing until inserted.
  let counterRow: { id: number } | null = null;
  before(() => {
    client.$executeRaw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      counterInserts.push({ sql: sqlText(strings), values });
      counterRow ??= { id: 1 };
      return 1;
    };
    counterModel.findUnique = async ({ where }: { where: unknown }) => {
      counterReads.push(where);
      return counterRow;
    };
  });
  beforeEach(() => {
    counterInserts.length = 0;
    counterReads.length = 0;
    counterRow = null;
  });
  after(() => {
    client.$executeRaw = originalExecuteRaw;
    counterModel.findUnique = originalFindUnique;
  });

  it("creates the class's counter row if missing, without INSERT IGNORE", async () => {
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(fakeTx({})), async () => {
        await GroupService.createGroup(classRef, [member.student_id], member.student_id);
      }));
    assert.equal(counterInserts.length, 1);
    const [insert] = counterInserts;
    // INSERT IGNORE would turn a too-long value into a truncated row and a warning.
    assert.doesNotMatch(insert!.sql, /IGNORE/i);
    assert.match(insert!.sql, /^INSERT INTO class_group_counter .* ON DUPLICATE KEY UPDATE last_group = last_group$/);
    assert.deepEqual(insert!.values, [classRef.semester_id, classRef.course_id, classRef.class]);
  });

  it("skips the counter insert when the row exists, so it never waits for the row's lock outside the transaction", async () => {
    counterRow = { id: 1 };
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(fakeTx({})), async () => {
        await GroupService.createGroup(classRef, [member.student_id], member.student_id);
      }));
    assert.deepEqual(counterInserts, []);
  });

  it("locks and updates the class's counter row by its id", async () => {
    counterRow = { id: 42 };
    const locks: { sql: string; values: unknown[] }[] = [];
    const counterUpdates: unknown[] = [];
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) =>
        run(fakeTx({ locks, counterUpdates })), async () => {
        await GroupService.createGroup(classRef, [member.student_id], member.student_id);
      }));
    assert.deepEqual(locks, [{ sql: "SELECT last_group FROM class_group_counter WHERE id = ? FOR UPDATE", values: [42] }]);
    assert.deepEqual(counterUpdates, [{ id: 42 }]);
  });

  it("gives every spelling of a class one turn at a time, as they share its counter row", async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => {
        const call = ++calls;
        order.push(`start ${call}`);
        if (call === 1) await gate;
        const result = await run(fakeTx({}));
        order.push(`end ${call}`);
        return result;
      }, async () => {
        // The database matches class names ignoring accents and character
        // width, so both requests find the same counter row.
        const first = GroupService.createGroup({ ...classRef, class: "ÅA01" }, [member.student_id], member.student_id);
        const second = GroupService.createGroup({ ...classRef, class: "ＡA01" }, [member.student_id], member.student_id);
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.deepEqual(order, ["start 1"]);
        release();
        await Promise.all([first, second]);
      }));
    assert.deepEqual(order, ["start 1", "end 1", "start 2", "end 2"]);
  });

  it("saves the class as the roster spells it, whatever spelling the request used", async () => {
    const rosterClass = { semester_id: "Semester", course_id: "COMP6100001", class: "LA01" };
    const created: Record<string, unknown>[] = [];
    await withStub(StudentService, "resolveClassMembers", async () => ({ ...(await enrolled()), rosterClass }), () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(fakeTx({ created })), async () => {
        await GroupService.createGroup(
          { semester_id: "semester", course_id: "comp6100001", class: "ｌa01" }, [member.student_id], member.student_id,
        );
      }));
    assert.deepEqual(created.map((row) => ({ semester_id: row.semester_id, course_id: row.course_id, class: row.class })),
      [rosterClass]);
    assert.deepEqual(counterReads[0], { class_group_counter_class_key: rosterClass });
    assert.deepEqual(counterInserts.map((insert) => insert.values), [Object.values(rosterClass)]);
  });

  it("keeps the request's spelling of a value whose roster spelling doesn't fit the column", async () => {
    // The database ignores combining accents and treats trailing spaces as
    // padding, so the roster's spellings match the request's, but at 22 and
    // 101 characters they don't fit the 20- and 100-character columns.
    const rosterClass = { semester_id: `Semester${" ".repeat(93)}`, course_id: "COMP6100001", class: `L${"\u0301".repeat(18)}A01` };
    const requested = { semester_id: "semester", course_id: "comp6100001", class: "LA01" };
    const saved = { semester_id: "semester", course_id: "COMP6100001", class: "LA01" };
    const created: Record<string, unknown>[] = [];
    await withStub(StudentService, "resolveClassMembers", async () => ({ ...(await enrolled()), rosterClass }), () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(fakeTx({ created })), async () => {
        await GroupService.createGroup(requested, [member.student_id], member.student_id);
      }));
    assert.deepEqual(created.map((row) => ({ semester_id: row.semester_id, course_id: row.course_id, class: row.class })),
      [saved]);
    assert.deepEqual(counterReads[0], { class_group_counter_class_key: saved });
    assert.deepEqual(counterInserts.map((insert) => insert.values), [Object.values(saved)]);
  });

  it("replies with each member's group, NIM and name, and not their Binusian ID", async () => {
    const created: Record<string, unknown>[] = [];
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(fakeTx({ created })), async () => {
        const rows = await GroupService.createGroup(classRef, [member.student_id], member.student_id);
        assert.deepEqual(rows, [{ group: 1, student_id: member.student_id, student_name: member.student_name }]);
      }));
    // The saved row keeps it, for the project upload to copy.
    assert.equal(created[0]?.student_binusian_id, member.student_binusian_id);
  });

  it("answers 409 when a query outside the transaction can't get a pool connection (driver error 45028)", async () => {
    const poolTimeout = new Prisma.PrismaClientKnownRequestError("Database error. Code: `45028`. Message: `pool timeout`", {
      code: "P2039", clientVersion: "test",
      meta: { driverAdapterError: { cause: { originalCode: "45028", kind: "mysql" } } },
    });
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(counterModel, "findUnique", async () => { throw poolTimeout; }, async () => {
        await assert.rejects(
          GroupService.createGroup(classRef, [member.student_id], member.student_id),
          (error: unknown) => error instanceof ServiceError && error.status === 409,
        );
      }));
  });

  it("doesn't treat other driver errors as a busy pool", () => {
    const other = new Prisma.PrismaClientKnownRequestError("Raw query failed. Code: `1406`", {
      code: "P2010", clientVersion: "test",
      meta: { driverAdapterError: { cause: { originalCode: "1406", kind: "mysql" } } },
    });
    assert.equal(isPoolTimeout(other), false);
    assert.equal(isPoolTimeout(knownError("P2028")), true);
  });

  it("waits up to 10 s for a pool connection, at Read Committed", async () => {
    let options: unknown;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown, opts: unknown) => {
        options = opts;
        return run(fakeTx({}));
      }, async () => {
        await GroupService.createGroup(classRef, [member.student_id], member.student_id);
      }));
    assert.deepEqual(options, { isolationLevel: "ReadCommitted", maxWait: 10_000 });
  });

  it("answers 409, without retrying, when no pool connection frees up (P2028)", async () => {
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async () => { calls++; throw knownError("P2028"); }, async () => {
        await assert.rejects(
          GroupService.createGroup(classRef, [member.student_id], member.student_id),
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
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id], member.student_id), ServiceError);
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
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id], member.student_id), ServiceError);
      }));
    assert.deepEqual(reads, ["temporary_group", "project"]);
  });

  it("numbers past a deleted group's number and moves the counter to the new number", async () => {
    const savedCounter: number[] = [];
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) =>
        run(fakeTx({ lastGroup: 4, temporaryMax: 2, savedCounter })), async () => {
        const rows = await GroupService.createGroup(classRef, [member.student_id], member.student_id);
        assert.deepEqual(rows.map((row) => row.group), [5]);
      }));
    assert.deepEqual(savedCounter, [5]);
  });

  it("does not move the counter when a member is already taken", async () => {
    const savedCounter: number[] = [];
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) =>
        run(fakeTx({ existingMember: true, savedCounter })), async () => {
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id], member.student_id), ServiceError);
      }));
    assert.deepEqual(savedCounter, []);
  });

  it("rejects a member listed twice before touching the database", async () => {
    let resolved = false;
    await withStub(StudentService, "resolveClassMembers", async () => { resolved = true; return enrolled(); }, async () => {
      await assert.rejects(
        GroupService.createGroup(classRef, ["2701000001", "", "2701000001 "], "2701000001"),
        (error: unknown) => error instanceof ServiceError && error.status === 400
          && error.message === "Listed more than once: 2701000001",
      );
    });
    assert.equal(resolved, false);
  });

  it("asks for a member when every slot is blank", async () => {
    await assert.rejects(
      GroupService.createGroup(classRef, ["", " "], member.student_id),
      (error: unknown) => error instanceof ServiceError && error.status === 400
        && error.message === "Choose at least one group member",
    );
  });

  it("refuses a group that doesn't include the signed-in student, before reading the roster", async () => {
    let resolved = false;
    await withStub(StudentService, "resolveClassMembers", async () => { resolved = true; return enrolled(); }, async () => {
      await assert.rejects(
        GroupService.createGroup(classRef, [member.student_id], "2701000099"),
        (error: unknown) => error instanceof ServiceError && error.status === 403
          && error.message === "You can only create a group that includes you.",
      );
    });
    assert.equal(resolved, false);
  });

  it("finds the signed-in student in the list whatever its case and surrounding spaces", async () => {
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) => run(fakeTx({})), async () => {
        const rows = await GroupService.createGroup(classRef, [" AB-1 "], "ab-1");
        assert.equal(rows.length, 1);
      }));
  });

  it("refuses a signed-in student who isn't enrolled, without saying which other students are", async () => {
    await withStub(StudentService, "resolveClassMembers",
      async () => ({ members: [], notEnrolled: ["2701000099", "2701000002"] }), async () => {
        await assert.rejects(
          GroupService.createGroup(classRef, ["2701000099", "2701000002"], "2701000099"),
          (error: unknown) => error instanceof ServiceError && error.status === 403
            && error.message === "You aren't enrolled in this class.",
        );
      });
  });

  it("numbers the group one past the highest waiting or submitted group", async () => {
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async (run: (tx: unknown) => unknown) =>
        run(fakeTx({ temporaryMax: 2, projectMax: 5 })), async () => {
        const rows = await GroupService.createGroup(classRef, [member.student_id], member.student_id);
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
          GroupService.createGroup(classRef, [member.student_id], member.student_id),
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
        const rows = await GroupService.createGroup(classRef, [member.student_id], member.student_id);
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
          GroupService.createGroup(classRef, [member.student_id], member.student_id),
          (error: unknown) => error instanceof ServiceError && error.status === 409,
        );
      }));
    assert.equal(calls, 5);
  });

  it("does not retry other database errors", async () => {
    let calls = 0;
    await withStub(StudentService, "resolveClassMembers", enrolled, () =>
      withStub(prisma, "$transaction", async () => { calls++; throw knownError("P2003"); }, async () => {
        await assert.rejects(GroupService.createGroup(classRef, [member.student_id], member.student_id), { code: "P2003" });
      }));
    assert.equal(calls, 1);
  });
});

describe("GroupService.getStudentGroup", () => {
  it("replies with each member's group, NIM and name, and not their Binusian ID", async () => {
    const saved = [
      { id: 7, ...classRef, group: 3, ...member },
      { id: 8, ...classRef, group: 3, student_id: "2701000002", student_name: "Budi", student_binusian_id: "BN002" },
    ];
    const model = prisma.temporaryGroup as unknown as Record<string, unknown>;
    await withStub(model, "findFirst", async ({ select }: { select?: Record<string, boolean> }) => pick(saved[0]!, select), () =>
      withStub(model, "findMany", async ({ select }: { select?: Record<string, boolean> }) =>
        saved.map((row) => pick(row, select)), async () => {
        assert.deepEqual(await GroupService.getStudentGroup(classRef, member.student_id), [
          { group: 3, student_id: member.student_id, student_name: member.student_name },
          { group: 3, student_id: "2701000002", student_name: "Budi" },
        ]);
      }));
  });
});

describe("withClassTurn", () => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => { resolve = r; });
    return { promise, resolve };
  };

  it("runs one request per class at a time, in arrival order", async () => {
    const order: string[] = [];
    const gate = deferred();
    const first = withClassTurn("class-a", 1_000, async () => { order.push("a1 start"); await gate.promise; order.push("a1 end"); });
    const second = withClassTurn("class-a", 1_000, async () => { order.push("a2"); });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(order, ["a1 start"]);
    gate.resolve();
    await Promise.all([first, second]);
    assert.deepEqual(order, ["a1 start", "a1 end", "a2"]);
  });

  it("doesn't make other classes wait", async () => {
    const gate = deferred();
    const blocked = withClassTurn("class-b", 1_000, () => gate.promise);
    let ran = false;
    await withClassTurn("class-c", 1_000, async () => { ran = true; });
    assert.equal(ran, true);
    gate.resolve();
    await blocked;
  });

  it("answers 409 when the turn doesn't come in time, and keeps later requests queued behind the slow one", async () => {
    const order: string[] = [];
    const gate = deferred();
    const slow = withClassTurn("class-d", 1_000, async () => { await gate.promise; order.push("slow"); });
    await assert.rejects(
      withClassTurn("class-d", 20, async () => { order.push("timed out but ran"); }),
      (error: unknown) => error instanceof ServiceError && error.status === 409,
    );
    const later = withClassTurn("class-d", 1_000, async () => { order.push("later"); });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(order, []);
    gate.resolve();
    await Promise.all([slow, later]);
    assert.deepEqual(order, ["slow", "later"]);
  });

  it("moves on after a request fails", async () => {
    await assert.rejects(withClassTurn("class-e", 1_000, async () => { throw new Error("boom"); }), /boom/);
    assert.equal(await withClassTurn("class-e", 1_000, async () => "next"), "next");
  });
});