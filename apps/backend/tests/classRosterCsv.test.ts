import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "class-roster-csv-test-secret";
process.env.COOKIE_NAME = "class_roster_csv_test";

const { prisma } = await import("../api/prisma/client.js");
const { default: userRoutes } = await import("../api/routes/user/userRoutes.js");
const { default: SemesterService } = await import("../api/services/semester/semesterService.js");
const { prismaUserStore } = await import("../api/utils/csv/csvUserImport.js");
const { computeRemovalSnapshotToken, deleteByIdChunks } = await import(
  "../api/utils/removal/snapshotToken.js"
);
const { createFakeUserStore } = await import("./fakeUserStore.js");
const { createToken } = await import("../api/utils/auth/auth.js");

const admin = {
  id: 501,
  email: "admin@example.com",
  name: "Admin User",
  role: "Admin",
  user_type: "staff",
  student_id: null,
  lecturer_code: "D5000",
  credential_version: 0,
  microsoft_tenant_id: "11111111-2222-4333-8444-555555555555",
  microsoft_subject: "roster-admin-subject",
};
const adminCookie = `class_roster_csv_test=${
  createToken(
    admin.lecturer_code,
    "BN5000",
    admin.name,
    admin.email,
    ["Admin", "Lecturer"],
    "",
    "Admin",
    admin.id,
    0,
    admin.microsoft_tenant_id,
    admin.microsoft_subject
  ).token
}`;

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/user", userRoutes);

type TxRow = {
  id?: number;
  semester_id: string;
  lecturer_code: string;
  lecturer_name: string;
  course_code: string;
  course_name: string;
  class: string;
  location: string;
  import_batch_id: string | null;
};

type StudentRow = {
  id?: number;
  semester_id: string;
  student_id: string;
  student_name: string;
  course_code: string;
  class: string;
  import_batch_id: string | null;
};

let nextRowId = 1;
let classTransactions: TxRow[] = [];
let studentEnrolments: StudentRow[] = [];

const originals: [Record<string, unknown>, string, unknown][] = [];
const stub = (target: object, key: string, fn: unknown) => {
  const record = target as Record<string, unknown>;
  originals.push([record, key, record[key]]);
  record[key] = fn;
};

const collationKey = (value: string) =>
  value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ +$/, "");

const matchesWhere = (row: Record<string, unknown>, where: Record<string, unknown> | undefined): boolean => {
  if (!where) return true;
  if (Array.isArray(where.OR)) {
    return where.OR.some((clause) => matchesWhere(row, clause as Record<string, unknown>));
  }
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    const actual = row[key];
    if (expected && typeof expected === "object" && "not" in expected) {
      return actual !== (expected as { not: unknown }).not;
    }
    if (expected && typeof expected === "object" && "in" in expected) {
      return ((expected as { in: unknown[] }).in ?? []).includes(actual);
    }
    return typeof actual === "string" && typeof expected === "string"
      ? collationKey(actual) === collationKey(expected)
      : actual === expected;
  });
};

beforeEach(() => {
  nextRowId = 1;
  classTransactions = [];
  studentEnrolments = [];
  mock.method(prismaUserStore, "collationKeys", createFakeUserStore().collationKeys);
  stub(prisma.user, "findUnique", async () => ({ ...admin }));
  stub(prisma, "$transaction", async (fn: (tx: typeof prisma) => unknown) => fn(prisma));

  stub(prisma.classTransaction, "findMany", async (args?: { where?: Record<string, unknown> }) =>
    classTransactions
      .map((row) => (row.id === undefined ? (row.id = nextRowId++, row) : row))
      .filter((row) => matchesWhere(row, args?.where))
  );
  stub(prisma.classTransaction, "count", async (args?: { where?: Record<string, unknown> }) =>
    classTransactions.filter((row) => matchesWhere(row, args?.where)).length
  );
  stub(prisma.classTransaction, "createMany", async (args: { data: TxRow[] }) => {
    let count = 0;
    for (const row of args.data) {
      const exists = classTransactions.some(
        (other) =>
          collationKey(other.semester_id) === collationKey(row.semester_id) &&
          collationKey(other.lecturer_code) === collationKey(row.lecturer_code) &&
          collationKey(other.course_code) === collationKey(row.course_code) &&
          collationKey(other.class) === collationKey(row.class)
      );
      if (!exists) {
        classTransactions.push({ ...row, id: row.id ?? nextRowId++ });
        count += 1;
      }
    }
    return { count };
  });
  stub(prisma.classTransaction, "deleteMany", async (args?: { where?: Record<string, unknown> }) => {
    const before = classTransactions.length;
    classTransactions = classTransactions.filter((row) => !matchesWhere(row, args?.where));
    return { count: before - classTransactions.length };
  });

  stub(prisma.studentListTransaction, "findMany", async (args?: { where?: Record<string, unknown> }) =>
    studentEnrolments
      .map((row) => (row.id === undefined ? (row.id = nextRowId++, row) : row))
      .filter((row) => matchesWhere(row, args?.where))
  );
  stub(prisma.studentListTransaction, "count", async (args?: { where?: Record<string, unknown> }) =>
    studentEnrolments.filter((row) => matchesWhere(row, args?.where)).length
  );
  stub(prisma.studentListTransaction, "createMany", async (args: { data: StudentRow[] }) => {
    let count = 0;
    for (const row of args.data) {
      const exists = studentEnrolments.some(
        (other) =>
          collationKey(other.semester_id) === collationKey(row.semester_id) &&
          collationKey(other.student_id) === collationKey(row.student_id) &&
          collationKey(other.course_code) === collationKey(row.course_code) &&
          collationKey(other.class) === collationKey(row.class)
      );
      if (!exists) {
        studentEnrolments.push({ ...row, id: row.id ?? nextRowId++ });
        count += 1;
      }
    }
    return { count };
  });
  stub(prisma.studentListTransaction, "deleteMany", async (args?: { where?: Record<string, unknown> }) => {
    const before = studentEnrolments.length;
    studentEnrolments = studentEnrolments.filter((row) => !matchesWhere(row, args?.where));
    return { count: before - studentEnrolments.length };
  });

  mock.method(SemesterService, "getAllSemesterData", async () => ({
    usable: true,
    fromCache: false,
    data: [
      { SemesterID: "SEM-2610", Description: "Odd Semester 2026/2027" },
      { SemesterID: "SEM-2620", Description: "Even Semester 2026/2027" },
    ],
  }));
});

afterEach(() => {
  mock.restoreAll();
  while (originals.length > 0) {
    const [target, key, value] = originals.pop()!;
    target[key] = value;
  }
});

after(async () => prisma.$disconnect());

describe("Class transactions CSV import and scoped removal (AR-09, AR-10, GB-17)", () => {
  const txHeader = "term_code,lecturer_code,lecturer_name,course_code,course_name,class,location";

  it("resolves semester per row, reports invalid/duplicate rows, and stamps import_batch_id", async () => {
    classTransactions.push({
      semester_id: "SEM-2610",
      lecturer_code: "D0001",
      lecturer_name: "Existing",
      course_code: "COMP6100",
      course_name: "SE",
      class: "LA01",
      location: "KMG",
      import_batch_id: "earlier-batch",
    });

    const csv = [
      txHeader,
      "2610,D0001,Existing,COMP6100,SE,LA01,KMG", // line 2: already in DB
      "2610,D0002,Ada,COMP6100,SE,LA02,KMG", // line 3: valid SEM-2610
      "2620,D0002,Ada,COMP6100,SE,LA02,KMG", // line 4: valid SEM-2620 (different semester!)
      "2620,D0002,Ada,COMP6100,SE,LA02,ALS", // line 5: duplicate in file (same composite key)
      "1999,D0003,Bob,COMP6100,SE,LA03,KMG", // line 6: malformed term_code
      "2710,D0004,Cy,COMP6100,SE,LA04,KMG", // line 7: unknown semester in Bluejack
      "2610,,Missing Code,COMP6100,SE,LA05,KMG", // line 8: missing lecturer_code
    ].join("\n");

    const response = await request(app)
      .post("/api/user/admin/upload-transaction-csv")
      .set("Cookie", adminCookie)
      .attach("file", Buffer.from(csv), { filename: "tx.csv", contentType: "text/csv" });

    assert.equal(response.status, 200, JSON.stringify(response.body));
    const report = response.body.data;
    assert.equal(report.totalParsed, 7);
    assert.equal(report.createdCount, 2);
    assert.equal(report.skippedCount, 2);
    assert.equal(report.failedCount, 3);
    assert.equal(typeof report.importBatchId, "string");
    assert.deepEqual(
      report.errors.map((e: { line: number }) => e.line),
      [2, 5, 6, 7, 8]
    );
    assert.match(report.errors[0].errors[0], /already exists/);
    assert.match(report.errors[1].errors[0], /Duplicate record within the uploaded file/);
    assert.match(report.errors[2].errors[0], /term_code/);
    assert.match(report.errors[3].errors[0], /unknown semester "2710"/);
    assert.match(report.errors[4].errors[0], /lecturer_code/);

    const newlyInserted = classTransactions.filter((row) => row.import_batch_id === report.importBatchId);
    assert.deepEqual(
      newlyInserted.map((row) => row.semester_id),
      ["SEM-2610", "SEM-2620"]
    );
  });

  it("reports rows dropped by a concurrent race on class transaction import (GB-17)", async () => {
    const originalCreateMany = prisma.classTransaction.createMany;
    stub(prisma.classTransaction, "createMany", async (args: { data: TxRow[] }) => {
      // Simulate another upload winning the first row before our insert runs.
      classTransactions.push({ ...args.data[0]!, import_batch_id: "raced-other-batch" });
      return originalCreateMany(args as never);
    });

    const csv = [
      txHeader,
      "2610,D0010,Ada,COMP6100,SE,LA01,KMG",
      "2620,D0011,Bob,COMP6100,SE,LA02,KMG",
    ].join("\n");

    const response = await request(app)
      .post("/api/user/admin/upload-transaction-csv")
      .set("Cookie", adminCookie)
      .attach("file", Buffer.from(csv), { filename: "tx.csv", contentType: "text/csv" });

    assert.equal(response.status, 200);
    assert.equal(response.body.data.createdCount, 1);
    assert.equal(response.body.data.skippedCount, 1);
    assert.deepEqual(response.body.data.errors, [
      { line: 2, errors: ["Skipped as duplicate during concurrent import"] },
    ]);
  });

  it("scopes class transaction DELETE to semester or import batch with count confirmation", async () => {
    classTransactions.push(
      {
        semester_id: "SEM-2610",
        lecturer_code: "D1",
        lecturer_name: "Ada",
        course_code: "COMP1",
        course_name: "C1",
        class: "LA01",
        location: "KMG",
        import_batch_id: "batch-a",
      },
      {
        semester_id: "SEM-2620",
        lecturer_code: "D2",
        lecturer_name: "Bob",
        course_code: "COMP2",
        course_name: "C2",
        class: "LA02",
        location: "KMG",
        import_batch_id: "batch-b",
      }
    );

    // Unscoped delete refused with clean validation message (no empty path prefix).
    const unscoped = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({});
    assert.equal(unscoped.status, 400);
    assert.deepEqual(unscoped.body.errors, [
      "scope is required (provide semester_id or import_batch_id)",
    ]);
    assert.equal(classTransactions.length, 2);

    // Preview count via query string includes snapshotToken.
    const preview = await request(app)
      .delete("/api/user/admin/class-transactions")
      .query({ semester_id: "SEM-2610" })
      .set("Cookie", adminCookie);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.data.confirmed, false);
    assert.equal(preview.body.data.matchingCount, 1);
    assert.equal(typeof preview.body.data.snapshotToken, "string");
    assert.deepEqual(preview.body.data.scope, { semester_id: "SEM-2610" });
    assert.equal(classTransactions.length, 2);
    const snapshotToken = preview.body.data.snapshotToken as string;

    // Preview with includeRows returns full server-scoped rows for backup export.
    const previewWithRows = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({ semester_id: "SEM-2610", confirm: false, includeRows: true });
    assert.equal(previewWithRows.status, 200);
    assert.equal(previewWithRows.body.data.matchingCount, 1);
    assert.equal(previewWithRows.body.data.snapshotToken, snapshotToken);
    assert.equal(previewWithRows.body.data.rows.length, 1);
    assert.equal(previewWithRows.body.data.rows[0].lecturer_code, "D1");

    // Confirm without expectedCount rejected with clean message (not doubled).
    const noCount = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({ semester_id: "SEM-2610", confirm: true, expectedSnapshotToken: snapshotToken });
    assert.equal(noCount.status, 400);
    assert.deepEqual(noCount.body.errors, [
      "expectedCount is required when confirm is true",
    ]);

    // Confirm without expectedSnapshotToken rejected with 400.
    const noToken = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({ semester_id: "SEM-2610", confirm: true, expectedCount: 1 });
    assert.equal(noToken.status, 400);
    assert.deepEqual(noToken.body.errors, [
      "expectedSnapshotToken is required when confirm is true",
    ]);

    // Mismatched expectedCount returns 409 and deletes nothing.
    const mismatch = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({
        semester_id: "SEM-2610",
        confirm: true,
        expectedCount: 2,
        expectedSnapshotToken: snapshotToken,
      });
    assert.equal(mismatch.status, 409);
    assert.equal(classTransactions.length, 2);

    // Stale snapshotToken (ABA swap) returns 409 and deletes nothing.
    const staleSnapshot = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({
        semester_id: "SEM-2610",
        confirm: true,
        expectedCount: 1,
        expectedSnapshotToken: "0000000000000000000000000000000000000000000000000000000000000000",
      });
    assert.equal(staleSnapshot.status, 409);
    assert.equal(classTransactions.length, 2);

    // Confirmed delete removes only SEM-2610, leaving SEM-2620 intact.
    const deleted = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({
        semester_id: "SEM-2610",
        confirm: true,
        expectedCount: 1,
        expectedSnapshotToken: snapshotToken,
      });
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body.data, {
      confirmed: true,
      matchingCount: 1,
      deletedCount: 1,
      scope: { semester_id: "SEM-2610" },
    });
    assert.deepEqual(
      classTransactions.map((row) => row.semester_id),
      ["SEM-2620"]
    );
  });

  it("reports accent-equivalent duplicates with the duplicate message, not concurrent race", async () => {
    classTransactions.push({
      semester_id: "SEM-2610",
      lecturer_code: "D0001",
      lecturer_name: "Ada",
      course_code: "COMP6047",
      course_name: "Algo",
      class: "LA01",
      location: "KMG",
      import_batch_id: "earlier-batch",
    });

    const csv = [
      txHeader,
      "2610,D0001,Ada,CÖMP6047,Algo,LA01,KMG", // line 2: matches existing COMP6047 under utf8mb4_unicode_ci
      "2610,D0002,Bob,COMP6500,SE,LA02,KMG", // line 3: created
      "2610,D0002,Bob,CÖMP6500,SE,LA02,KMG", // line 4: in-file duplicate of line 3
    ].join("\n");

    const response = await request(app)
      .post("/api/user/admin/upload-transaction-csv")
      .set("Cookie", adminCookie)
      .attach("file", Buffer.from(csv), { filename: "tx.csv", contentType: "text/csv" });

    assert.equal(response.status, 200);
    assert.equal(response.body.data.createdCount, 1);
    assert.equal(response.body.data.skippedCount, 2);
    assert.deepEqual(response.body.data.errors, [
      { line: 2, errors: ["Class transaction already exists in the system"] },
      { line: 4, errors: ["Duplicate record within the uploaded file"] },
    ]);
  });

  it("aborts with 409 inside the transaction if deleteMany sees an extra row committed after the snapshot read", async () => {
    let rolledBack = false;
    stub(prisma, "$transaction", async (fn: (tx: typeof prisma) => unknown) => {
      try {
        return await fn(prisma);
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    });
    stub(prisma.classTransaction, "findMany", async () => [{ id: 1 }, { id: 2 }]);
    let callCount = 0;
    stub(prisma.classTransaction, "deleteMany", async () => {
      callCount += 1;
      // First deleteMany removes the 2 previewed IDs; second deleteMany finds 1 extra phantom row.
      return callCount === 1 ? { count: 2 } : { count: 1 };
    });

    const response = await request(app)
      .delete("/api/user/admin/class-transactions")
      .set("Cookie", adminCookie)
      .send({
        semester_id: "SEM-2610",
        confirm: true,
        expectedCount: 2,
        expectedSnapshotToken: computeRemovalSnapshotToken([1, 2]),
      });

    assert.equal(response.status, 409);
    assert.equal(rolledBack, true);
    assert.match(response.body.errors, /Expected 2 matching rows, but found 3/);
  });

  it("chunks large ID lists in deleteByIdChunks to stay below MySQL's parameter limit", async () => {
    const chunks: number[][] = [];
    const ids = Array.from({ length: 12 }, (_, i) => i + 1);
    const total = await deleteByIdChunks(
      ids,
      async (chunk) => {
        chunks.push(chunk);
        return { count: chunk.length };
      },
      5
    );
    assert.equal(total, 12);
    assert.deepEqual(chunks, [
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
      [11, 12],
    ]);
  });

  it("keeps cached semester matches and reports unverified term codes per line when a fresh Bluejack refresh fails", async () => {
    mock.method(SemesterService, "getAllSemesterData", async (opts?: { fresh?: boolean }) => {
      if (opts?.fresh) {
        return { usable: false, fromCache: false, data: null, errors: { message: "Bluejack down" } };
      }
      return {
        usable: true,
        fromCache: true,
        data: [{ SemesterID: "SEM-2610", Description: "Odd Semester 2026/2027" }],
      };
    });

    const csv = [
      txHeader,
      "2610,D0001,Ada,COMP6100,SE,LA01,KMG", // cached -> should still import!
      "2720,D0002,Bob,COMP6101,AI,LA02,KMG", // valid BINUS term code, uncached + refresh failed -> reported per line!
    ].join("\n");

    const response = await request(app)
      .post("/api/user/admin/upload-transaction-csv")
      .set("Cookie", adminCookie)
      .attach("file", Buffer.from(csv), { filename: "tx.csv", contentType: "text/csv" });

    assert.equal(response.status, 200);
    assert.equal(response.body.data.createdCount, 1);
    assert.equal(response.body.data.failedCount, 1);
    assert.ok(response.body.data.importBatchId);
    assert.deepEqual(response.body.data.errors, [
      { line: 3, errors: ['term_code: could not verify semester "2720" (Bluejack unavailable)'] },
    ]);
  });

  it("returns 200 with importBatchId and a summary error if post-race read-back findMany fails", async () => {
    stub(prisma.classTransaction, "createMany", async () => ({ count: 1 }));
    let findCalls = 0;
    stub(prisma.classTransaction, "findMany", async () => {
      findCalls += 1;
      if (findCalls === 1) return []; // pre-insert existing check
      throw new Error("transient read failure"); // post-insert race read-back fails
    });

    const csv = [
      txHeader,
      "2610,D0001,Ada,COMP6100,SE,LA01,KMG",
      "2610,D0002,Bob,COMP6101,AI,LA02,KMG",
    ].join("\n");

    const response = await request(app)
      .post("/api/user/admin/upload-transaction-csv")
      .set("Cookie", adminCookie)
      .attach("file", Buffer.from(csv), { filename: "tx.csv", contentType: "text/csv" });

    assert.equal(response.status, 200);
    assert.equal(response.body.data.createdCount, 1);
    assert.equal(response.body.data.skippedCount, 1);
    assert.ok(response.body.data.importBatchId);
    assert.deepEqual(response.body.data.errors, [
      { line: 0, errors: ["1 row skipped as duplicate during concurrent import"] },
    ]);
  });
});

describe("Student lab roster CSV import and scoped removal (AR-09, AR-10)", () => {
  const rosterHeader = "student_id,student_name,term_code,course_code,class";

  it("reports non-lab classes instead of silently dropping them and resolves semesters per row", async () => {
    const csv = [
      rosterHeader,
      "2501959296,Ada,2610,COMP6100,LA01", // line 2: valid SEM-2610
      "2501959297,Bob,2620,COMP6100,LB02", // line 3: valid SEM-2620
      "2501959298,Cy,2610,COMP6100,BA01", // line 4: non-lab class -> explicitly reported!
      "2501959296,Ada,2610,COMP6100,LA01", // line 5: in-file duplicate
    ].join("\n");

    const response = await request(app)
      .post("/api/user/admin/upload-student-roster-csv")
      .set("Cookie", adminCookie)
      .attach("file", Buffer.from(csv), { filename: "roster.csv", contentType: "text/csv" });

    assert.equal(response.status, 200, JSON.stringify(response.body));
    const report = response.body.data;
    assert.equal(report.totalParsed, 4);
    assert.equal(report.createdCount, 2);
    assert.equal(report.skippedCount, 1);
    assert.equal(report.failedCount, 1);
    assert.ok(report.importBatchId);
    assert.deepEqual(report.errors, [
      { line: 4, errors: ['class: must be a lab class starting with "L"'] },
      { line: 5, errors: ["Duplicate record within the uploaded file"] },
    ]);
    assert.deepEqual(
      studentEnrolments.map((row) => [row.student_id, row.semester_id]),
      [
        ["2501959296", "SEM-2610"],
        ["2501959297", "SEM-2620"],
      ]
    );
  });

  it("scopes student enrolment DELETE to import_batch_id with count confirmation", async () => {
    studentEnrolments.push(
      {
        semester_id: "SEM-2610",
        student_id: "2501959296",
        student_name: "Ada",
        course_code: "COMP6100",
        class: "LA01",
        import_batch_id: "batch-keep",
      },
      {
        semester_id: "SEM-2610",
        student_id: "2501959297",
        student_name: "Bob",
        course_code: "COMP6100",
        class: "LA01",
        import_batch_id: "batch-drop",
      }
    );

    const preview = await request(app)
      .delete("/api/user/admin/student-enrolments")
      .set("Cookie", adminCookie)
      .send({ import_batch_id: "batch-drop" });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.data.confirmed, false);
    assert.equal(preview.body.data.matchingCount, 1);

    const confirmed = await request(app)
      .delete("/api/user/admin/student-enrolments")
      .set("Cookie", adminCookie)
      .send({
        import_batch_id: "batch-drop",
        confirm: true,
        expectedCount: 1,
        expectedSnapshotToken: preview.body.data.snapshotToken,
      });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.data.deletedCount, 1);
    assert.deepEqual(
      studentEnrolments.map((row) => row.import_batch_id),
      ["batch-keep"]
    );
  });

  it("returns distinct student enrolment semester and import batch scopes without fetching full rows", async () => {
    studentEnrolments.push(
      {
        semester_id: "SEM-2610",
        student_id: "2501959296",
        student_name: "Ada",
        course_code: "COMP6100",
        class: "LA01",
        import_batch_id: "batch-1",
      },
      {
        semester_id: "SEM-2610",
        student_id: "2501959297",
        student_name: "Bob",
        course_code: "COMP6100",
        class: "LA01",
        import_batch_id: "batch-1",
      },
      {
        semester_id: "SEM-2620",
        student_id: "2501959298",
        student_name: "Cy",
        course_code: "COMP6100",
        class: "LB01",
        import_batch_id: null,
      }
    );

    const findManyCalls: unknown[] = [];
    const originalFindMany = prisma.studentListTransaction.findMany;
    stub(prisma.studentListTransaction, "findMany", async (args?: Record<string, unknown>) => {
      findManyCalls.push(args);
      return originalFindMany(args as never);
    });

    const response = await request(app)
      .get("/api/user/admin/student-enrolment-scopes")
      .set("Cookie", adminCookie);

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data, {
      semesterIds: ["SEM-2610", "SEM-2620"],
      importBatchIds: ["batch-1"],
    });
    assert.equal(findManyCalls.length, 2);
    assert.ok(
      findManyCalls.every(
        (args) =>
          typeof args === "object" &&
          args !== null &&
          Array.isArray((args as { distinct?: unknown }).distinct) &&
          typeof (args as { select?: unknown }).select === "object"
      ),
      "uses distinct + select projections instead of loading full enrolment rows"
    );
  });
});
