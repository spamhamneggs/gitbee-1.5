// Scoped DELETE confirmation & 409 rollback against a real MySQL/MariaDB database.
// Verifies that InnoDB rolls back deletes when a concurrent transaction inserts a
// matching row between the transaction's snapshot SELECT and DELETE, that ABA swaps
// (same count, different row IDs) fail with 409 via snapshotToken, and that
// privileged user roles (Admin, SCC, HoP) are never bulk-deleted.
//
// Skipped unless TEST_DATABASE_URL points at a migrated database, e.g.
//   TEST_DATABASE_URL=mysql://root:<password>@localhost:3306/gitbee_test pnpm --filter gitbee_backend test
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, it } from "node:test";

const databaseUrl = process.env.TEST_DATABASE_URL;
// The Prisma client reads DATABASE_URL when it's first imported.
process.env.DATABASE_URL = databaseUrl ?? "mysql://test:test@127.0.0.1:3306/test";

const { prisma } = await import("../api/prisma/client.js");
const { default: ClassRosterService } = await import(
  "../api/services/class/classRosterService.js"
);
const { default: UserService } = await import("../api/services/user/userService.js");
const { ServiceError } = await import("../api/utils/response/response.js");

const run = randomBytes(4).toString("hex");
const semesterId = `MYSQL-ROLLBACK-${run}`;
const batchPrefix = `rollback-${run}`;
const domain = `${run}.rollback.example.com`;

after(async () => {
  if (databaseUrl) {
    await prisma.classTransaction.deleteMany({ where: { semester_id: semesterId } });
    await prisma.studentListTransaction.deleteMany({ where: { semester_id: semesterId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${domain}` } } });
  }
  await prisma.$disconnect();
});

describe(
  "Scoped DELETE 409 rollback against MySQL",
  { skip: databaseUrl ? false : "set TEST_DATABASE_URL to a migrated MySQL database" },
  () => {
    it("rolls back class transaction deletes in InnoDB on concurrent insert and rejects ABA swaps", async () => {
      const batchId = `${batchPrefix}-tx`;
      await prisma.classTransaction.createMany({
        data: [
          {
            semester_id: semesterId,
            lecturer_code: `D${run}1`,
            lecturer_name: "Ada",
            course_code: "COMP6100",
            course_name: "SE",
            class: "LA01",
            location: "KMG",
            import_batch_id: batchId,
          },
          {
            semester_id: semesterId,
            lecturer_code: `D${run}2`,
            lecturer_name: "Bob",
            course_code: "COMP6100",
            course_name: "SE",
            class: "LA02",
            location: "KMG",
            import_batch_id: batchId,
          },
        ],
      });

      const preview = await ClassRosterService.deleteClassTransactions({
        scope: { semester_id: semesterId },
        confirm: false,
      });
      assert.equal(preview.matchingCount, 2);
      assert.ok(preview.snapshotToken);

      // Simulate a real concurrent InnoDB commit right after the transaction's
      // initial snapshot read and before deleteMany runs.
      const originalTransaction = prisma.$transaction.bind(prisma);
      let injected = false;
      (prisma as unknown as { $transaction: unknown }).$transaction = (
        fn: (tx: typeof prisma) => Promise<unknown>,
        options?: unknown
      ) =>
        originalTransaction(async (tx) => {
          const originalFindMany = tx.classTransaction.findMany.bind(tx.classTransaction);
          (tx.classTransaction as unknown as { findMany: unknown }).findMany = async (
            args: Parameters<typeof originalFindMany>[0]
          ) => {
            const rows = await originalFindMany(args);
            if (!injected) {
              injected = true;
              // Separate connection commits a 3rd matching row into the same semester.
              await prisma.classTransaction.create({
                data: {
                  semester_id: semesterId,
                  lecturer_code: `D${run}3`,
                  lecturer_name: "Cy",
                  course_code: "COMP6100",
                  course_name: "SE",
                  class: "LA03",
                  location: "KMG",
                  import_batch_id: batchId,
                },
              });
            }
            return rows;
          };
          return fn(tx as unknown as typeof prisma);
        }, options as never);

      try {
        await assert.rejects(
          ClassRosterService.deleteClassTransactions({
            scope: { semester_id: semesterId },
            confirm: true,
            expectedCount: 2,
            expectedSnapshotToken: preview.snapshotToken,
          }),
          (error: unknown) =>
            error instanceof ServiceError &&
            error.status === 409 &&
            /Expected 2 matching rows, but found 3/.test(error.message)
        );
      } finally {
        (prisma as unknown as { $transaction: unknown }).$transaction = originalTransaction;
      }

      // InnoDB rolled back the transaction: all 3 rows must still exist.
      assert.equal(
        await prisma.classTransaction.count({ where: { semester_id: semesterId } }),
        3
      );

      // ABA swap test: preview 3 rows, delete 1 and insert 1 different row so
      // count stays 3, then confirm with the stale snapshotToken -> 409 rollback.
      const beforeSwap = await ClassRosterService.deleteClassTransactions({
        scope: { semester_id: semesterId },
        confirm: false,
      });
      assert.equal(beforeSwap.matchingCount, 3);
      await prisma.classTransaction.deleteMany({
        where: { semester_id: semesterId, lecturer_code: `D${run}3` },
      });
      await prisma.classTransaction.create({
        data: {
          semester_id: semesterId,
          lecturer_code: `D${run}4`,
          lecturer_name: "Dee",
          course_code: "COMP6100",
          course_name: "SE",
          class: "LA04",
          location: "KMG",
          import_batch_id: batchId,
        },
      });
      await assert.rejects(
        ClassRosterService.deleteClassTransactions({
          scope: { semester_id: semesterId },
          confirm: true,
          expectedCount: 3,
          expectedSnapshotToken: beforeSwap.snapshotToken,
        }),
        (error: unknown) => error instanceof ServiceError && error.status === 409
      );
      assert.equal(
        await prisma.classTransaction.count({ where: { semester_id: semesterId } }),
        3
      );

      // Fresh preview + confirm deletes all 3 rows cleanly.
      const fresh = await ClassRosterService.deleteClassTransactions({
        scope: { semester_id: semesterId },
        confirm: false,
      });
      const confirmed = await ClassRosterService.deleteClassTransactions({
        scope: { semester_id: semesterId },
        confirm: true,
        expectedCount: fresh.matchingCount,
        expectedSnapshotToken: fresh.snapshotToken,
      });
      assert.equal(confirmed.deletedCount, 3);
      assert.equal(
        await prisma.classTransaction.count({ where: { semester_id: semesterId } }),
        0
      );
    });

    it("rolls back student enrolment deletes in InnoDB on concurrent insert", async () => {
      const batchId = `${batchPrefix}-roster`;
      await prisma.studentListTransaction.createMany({
        data: [
          {
            semester_id: semesterId,
            student_id: `25${run}1`,
            student_name: "Ada",
            course_code: "COMP6100",
            class: "LA01",
            import_batch_id: batchId,
          },
          {
            semester_id: semesterId,
            student_id: `25${run}2`,
            student_name: "Bob",
            course_code: "COMP6100",
            class: "LA01",
            import_batch_id: batchId,
          },
        ],
      });

      const preview = await ClassRosterService.deleteStudentEnrolments({
        scope: { semester_id: semesterId },
        confirm: false,
      });
      assert.equal(preview.matchingCount, 2);

      const originalTransaction = prisma.$transaction.bind(prisma);
      let injected = false;
      (prisma as unknown as { $transaction: unknown }).$transaction = (
        fn: (tx: typeof prisma) => Promise<unknown>,
        options?: unknown
      ) =>
        originalTransaction(async (tx) => {
          const originalFindMany = tx.studentListTransaction.findMany.bind(
            tx.studentListTransaction
          );
          (tx.studentListTransaction as unknown as { findMany: unknown }).findMany = async (
            args: Parameters<typeof originalFindMany>[0]
          ) => {
            const rows = await originalFindMany(args);
            if (!injected) {
              injected = true;
              await prisma.studentListTransaction.create({
                data: {
                  semester_id: semesterId,
                  student_id: `25${run}3`,
                  student_name: "Cy",
                  course_code: "COMP6100",
                  class: "LA01",
                  import_batch_id: batchId,
                },
              });
            }
            return rows;
          };
          return fn(tx as unknown as typeof prisma);
        }, options as never);

      try {
        await assert.rejects(
          ClassRosterService.deleteStudentEnrolments({
            scope: { semester_id: semesterId },
            confirm: true,
            expectedCount: 2,
            expectedSnapshotToken: preview.snapshotToken,
          }),
          (error: unknown) =>
            error instanceof ServiceError &&
            error.status === 409 &&
            /Expected 2 matching rows, but found 3/.test(error.message)
        );
      } finally {
        (prisma as unknown as { $transaction: unknown }).$transaction = originalTransaction;
      }

      assert.equal(
        await prisma.studentListTransaction.count({ where: { semester_id: semesterId } }),
        3
      );
    });

    it("rolls back user batch deletes on 409 and protects privileged roles in MySQL", async () => {
      const batchId = `${batchPrefix}-users`;
      await prisma.user.createMany({
        data: [
          {
            email: `lect1@${domain}`,
            name: "Lecturer One",
            role: "Lecturer",
            lecturer_code: `L${run}1`,
            import_batch_id: batchId,
          },
          {
            email: `lect2@${domain}`,
            name: "Lecturer Two",
            role: "Lecturer",
            lecturer_code: `L${run}2`,
            import_batch_id: batchId,
          },
          {
            email: `admin1@${domain}`,
            name: "Imported Admin",
            role: "Admin",
            lecturer_code: `A${run}1`,
            import_batch_id: batchId,
          },
        ],
      });

      const preview = await UserService.deleteUsersByBatch({
        import_batch_id: batchId,
        confirm: false,
      });
      assert.equal(preview.matchingCount, 2);
      assert.deepEqual(preview.roleCounts, { Lecturer: 2 });
      assert.deepEqual(preview.excludedPrivilegedCounts, { Admin: 1 });

      // Concurrent insert of a 3rd Lecturer triggers 409 rollback; all 4 remain.
      const originalTransaction = prisma.$transaction.bind(prisma);
      let injected = false;
      (prisma as unknown as { $transaction: unknown }).$transaction = (
        fn: (tx: typeof prisma) => Promise<unknown>,
        options?: unknown
      ) =>
        originalTransaction(async (tx) => {
          const originalFindMany = tx.user.findMany.bind(tx.user);
          (tx.user as unknown as { findMany: unknown }).findMany = async (
            args: Parameters<typeof originalFindMany>[0]
          ) => {
            const rows = await originalFindMany(args);
            if (!injected) {
              injected = true;
              await prisma.user.create({
                data: {
                  email: `lect3@${domain}`,
                  name: "Lecturer Three",
                  role: "Lecturer",
                  lecturer_code: `L${run}3`,
                  import_batch_id: batchId,
                },
              });
            }
            return rows;
          };
          return fn(tx as unknown as typeof prisma);
        }, options as never);

      try {
        await assert.rejects(
          UserService.deleteUsersByBatch({
            import_batch_id: batchId,
            confirm: true,
            expectedCount: 2,
            expectedSnapshotToken: preview.snapshotToken,
          }),
          (error: unknown) => error instanceof ServiceError && error.status === 409
        );
      } finally {
        (prisma as unknown as { $transaction: unknown }).$transaction = originalTransaction;
      }

      assert.equal(
        await prisma.user.count({ where: { import_batch_id: batchId } }),
        4
      );

      // Fresh confirm deletes the 3 Lecturers and leaves the imported Admin untouched.
      const fresh = await UserService.deleteUsersByBatch({
        import_batch_id: batchId,
        confirm: false,
      });
      assert.equal(fresh.matchingCount, 3);
      const deleted = await UserService.deleteUsersByBatch({
        import_batch_id: batchId,
        confirm: true,
        expectedCount: 3,
        expectedSnapshotToken: fresh.snapshotToken,
      });
      assert.equal(deleted.deletedCount, 3);

      const remaining = await prisma.user.findMany({
        where: { import_batch_id: batchId },
        select: { email: true, role: true },
      });
      assert.deepEqual(remaining, [{ email: `admin1@${domain}`, role: "Admin" }]);

      // Attempting to confirm-delete a batch containing only privileged accounts returns 403.
      const privilegedPreview = await UserService.deleteUsersByBatch({
        import_batch_id: batchId,
        confirm: false,
      });
      assert.equal(privilegedPreview.matchingCount, 0);
      assert.deepEqual(privilegedPreview.excludedPrivilegedCounts, { Admin: 1 });
      await assert.rejects(
        UserService.deleteUsersByBatch({
          import_batch_id: batchId,
          confirm: true,
          expectedCount: 0,
          expectedSnapshotToken: privilegedPreview.snapshotToken,
        }),
        (error: unknown) => error instanceof ServiceError && error.status === 403
      );
    });

    it("handles case-variant roles consistently between count preview, backup preview, and confirm in MySQL", async () => {
      const caseBatchId = `${batchPrefix}-case-roles`;
      await prisma.user.createMany({
        data: [
          {
            email: `upper@${domain}`,
            name: "Upper Role",
            role: "Lecturer",
            lecturer_code: `U${run}1`,
            import_batch_id: caseBatchId,
          },
          {
            email: `lower@${domain}`,
            name: "Lower Role",
            role: "lecturer",
            lecturer_code: `L${run}9`,
            import_batch_id: caseBatchId,
          },
        ],
      });

      const countPreview = await UserService.deleteUsersByBatch({
        import_batch_id: caseBatchId,
        confirm: false,
      });
      const rowsPreview = await UserService.deleteUsersByBatch({
        import_batch_id: caseBatchId,
        confirm: false,
        includeRows: true,
      });

      assert.equal(countPreview.matchingCount, 2);
      assert.equal(rowsPreview.matchingCount, 2);
      assert.equal(countPreview.snapshotToken, rowsPreview.snapshotToken);
      assert.deepEqual(countPreview.excludedPrivilegedCounts, {});
      assert.deepEqual(rowsPreview.excludedPrivilegedCounts, {});

      const deleted = await UserService.deleteUsersByBatch({
        import_batch_id: caseBatchId,
        confirm: true,
        expectedCount: countPreview.matchingCount,
        expectedSnapshotToken: countPreview.snapshotToken,
      });
      assert.equal(deleted.deletedCount, 2);
      assert.equal(
        await prisma.user.count({ where: { import_batch_id: caseBatchId } }),
        0
      );
    });
  }
);
