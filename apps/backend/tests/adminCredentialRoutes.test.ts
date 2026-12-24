import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "admin-credential-route-test-secret";
process.env.COOKIE_NAME = "test_auth";

const { prisma } = await import("../api/prisma/client.js");
const { default: userRoutes } = await import(
  "../api/routes/user/userRoutes.js"
);
const { default: authRoutes } = await import("../api/routes/auth/authRoutes.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");
const { createToken } = await import("../api/utils/auth/auth.js");
const { AuthMiddleware } = await import("../api/middlewares/authMiddleware.js");
const { verifyPassword } = await import("../api/utils/auth/password.js");
const { Prisma } = await import("../api/prisma/generated/prisma/client.js");

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/user", userRoutes);
app.use("/api/auth", authRoutes);
app.get("/api/auth-checked", AuthMiddleware(), (_req, res) => res.sendStatus(200));

const adminAccount = {
  id: 1,
  email: "admin@example.com",
  name: "Admin",
  role: "Admin",
  user_type: null,
  student_id: null,
  binusian_id: null,
  lecturer_code: "D5000",
  import_batch_id: null,
  created_at: new Date("2026-12-01T00:00:00Z"),
  credential_version: 0,
  microsoft_tenant_id: "11111111-2222-4333-8444-555555555555",
  microsoft_subject: "test-microsoft-subject",
};
const lecturerAccount = {
  ...adminAccount,
  id: 2,
  email: "lecturer@example.com",
  name: "Lecturer",
  role: "Lecturer",
  lecturer_code: "D5001",
};
const victimAdmin = {
  ...adminAccount,
  id: 3,
  email: "victim@example.com",
  name: "Victim",
  lecturer_code: "D5002",
};
const adminToken = createLocalToken(adminAccount).token;
const microsoftAdminToken = createToken(
  "D5000", "B5000", "Admin", "admin@example.com", ["Admin", "Lecturer"],
  "", "Admin", adminAccount.id, adminAccount.credential_version,
  "11111111-2222-4333-8444-555555555555", "test-microsoft-subject"
).token;
const lecturerToken = createLocalToken(lecturerAccount).token;
const victimToken = createLocalToken(victimAdmin).token;
let currentAdmin: typeof adminAccount | null = adminAccount;
let adminCredentialVersion = 0;
let victimCredentialVersion = 0;

const restores: (() => void)[] = [];
function stub<T extends object>(target: T, key: keyof T, value: unknown) {
  const object = target as Record<keyof T, unknown>;
  const original = object[key];
  object[key] = value;
  restores.push(() => { object[key] = original; });
}

beforeEach(() => {
  currentAdmin = adminAccount;
  adminCredentialVersion = 0;
  victimCredentialVersion = 0;
  stub(prisma.user, "findUnique", async ({ where }: { where: { id?: number; email?: string } }) => {
    if ((where.id === adminAccount.id || where.email === adminAccount.email) && currentAdmin) {
      return { ...currentAdmin, credential_version: adminCredentialVersion };
    }
    if (where.id === lecturerAccount.id || where.email === lecturerAccount.email) {
      return lecturerAccount;
    }
    if (where.id === victimAdmin.id || where.email === victimAdmin.email) {
      return { ...victimAdmin, credential_version: victimCredentialVersion };
    }
    return null;
  });
});
afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
});
after(async () => prisma.$disconnect());

describe("admin local credentials", () => {
  it("creates a user with a hashed password and returns no credential material", async () => {
    let createdPassword = "";
    stub(prisma.user, "create", async (args: unknown) => {
      const data = (args as { data: { password: string } }).data;
      createdPassword = data.password;
      return {
        id: 12,
        lecturer_code: "D501",
        email: "lecturer@example.com",
        name: "Lecturer",
        role: "Lecturer",
      };
    });

    const rawPassword = "initial-password";
    const response = await request(app)
      .post("/api/user/admin/insert-user")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        lecturer_code: "D501",
        email: "Lecturer@Example.com",
        name: "Lecturer",
        role: "Lecturer",
        password: rawPassword,
      });

    assert.equal(response.status, 200);
    assert.equal(createdPassword.startsWith("scrypt$"), true);
    assert.equal(await verifyPassword(rawPassword, createdPassword), true);
    assert.equal(JSON.stringify(response.body).includes(rawPassword), false);
    assert.equal(JSON.stringify(response.body).includes(createdPassword), false);
    assert.deepEqual(response.body.data, {
      id: 12,
      lecturer_code: "D501",
      email: "lecturer@example.com",
      name: "Lecturer",
      role: "Lecturer",
    });
  });

  it("lets an administrator set an existing user's password without returning the hash", async () => {
    let updatedPassword = "";
    stub(prisma.user, "update", async (args: unknown) => {
      const data = (args as { data: { password: string } }).data;
      updatedPassword = data.password;
      return { id: 12, email: "lecturer@example.com", name: "Lecturer" };
    });

    const rawPassword = "reset-password";
    const response = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: 12, password: rawPassword });

    assert.equal(response.status, 200);
    assert.equal(await verifyPassword(rawPassword, updatedPassword), true);
    assert.equal(JSON.stringify(response.body).includes(rawPassword), false);
    assert.equal(JSON.stringify(response.body).includes(updatedPassword), false);
    assert.deepEqual(response.body.data, {
      id: 12,
      email: "lecturer@example.com",
      name: "Lecturer",
    });
  });

  it("allows Microsoft-authenticated administrators with a local account to manage credentials", async () => {
    let updatedUserId = 0;
    stub(prisma.user, "update", async ({ where }: { where: { id: number } }) => {
      updatedUserId = where.id;
      return { id: where.id, email: adminAccount.email, name: adminAccount.name };
    });

    const response = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${microsoftAdminToken}`)
      .send({ id: victimAdmin.id, password: "recovery-password" });

    assert.equal(response.status, 200);
    assert.equal(updatedUserId, victimAdmin.id);
  });

  it("rejects stale Microsoft tokens after credential changes on AuthMiddleware routes", async () => {
    assert.equal(
      (await request(app).get("/api/auth-checked").set("Authorization", `Bearer ${microsoftAdminToken}`)).status,
      200
    );
    adminCredentialVersion += 1;
    assert.equal(
      (await request(app).get("/api/auth-checked").set("Authorization", `Bearer ${microsoftAdminToken}`)).status,
      401
    );
  });

  it("revokes administrator access to credential actions after resetting their own password", async () => {
    stub(prisma.user, "update", async ({ where }: { where: { id: number } }) => {
      if (where.id === adminAccount.id) adminCredentialVersion += 1;
      return { id: where.id, email: adminAccount.email, name: adminAccount.name };
    });

    const reset = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: adminAccount.id, password: "recovery-password" });
    const retry = await request(app)
      .post("/api/user/admin/insert-user")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        lecturer_code: "D501",
        email: "new@example.com",
        name: "New User",
        role: "Lecturer",
        password: "initial-password",
      });

    assert.equal(reset.status, 200);
    assert.equal(retry.status, 401);
  });

  it("protects the user listing and excludes credential version from returned fields", async () => {
    const unauthenticated = await request(app).get("/api/user/admin/get-user");
    assert.equal(unauthenticated.status, 401);

    const queries: { select?: Record<string, unknown> }[] = [];
    stub(prisma.user, "findMany", async (args: { select?: Record<string, unknown> }) => {
      queries.push(args);
      return [];
    });
    stub(prisma.user, "count", async () => 0);
    const response = await request(app)
      .get("/api/user/admin/get-user")
      .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(response.status, 200);
    assert.equal(queries.length, 4);
    assert.ok(queries.every(({ select }) => select && !("credential_version" in select)));
    assert.equal(JSON.stringify(response.body).includes("credential_version"), false);
  });

  it("returns a changed role without the credential version or Microsoft binding", async () => {
    // Answers like Prisma: the selected columns, or the whole row without a select.
    stub(prisma.user, "update", async ({ data, select }: { data: { role: string }; select?: Record<string, boolean> }) => {
      const row = Object.entries({ ...victimAdmin, ...data });
      return Object.fromEntries(select ? row.filter(([column]) => select[column]) : row);
    });

    const response = await request(app)
      .patch("/api/user/admin/update-role")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: String(victimAdmin.id), role: "SCC" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data, {
      id: 3,
      email: "victim@example.com",
      name: "Victim",
      role: "SCC",
      user_type: null,
      student_id: null,
      binusian_id: null,
      lecturer_code: "D5002",
      import_batch_id: null,
      created_at: "2026-12-01T00:00:00.000Z",
    });
  });

  it("sends cookies with the cross-origin Manage Users requests", async () => {
    const actions = await readFile(
      new URL("../../frontend/src/app/(pages)/(admin)/manage-users/actions.tsx", import.meta.url),
      "utf8"
    );
    const apiFetchSource = await readFile(
      new URL("../../frontend/src/lib/apiFetch.ts", import.meta.url),
      "utf8"
    );
    const updateRoleAction = actions.slice(
      actions.indexOf("export const updateUserRole"),
      actions.indexOf("export type UserCsvType")
    );
    const deleteAction = actions.slice(actions.indexOf("export const deleteImportedUsers"));

    assert.match(apiFetchSource, /credentials\s*=\s*"include"/);
    assert.ok(actions.includes('from "@/lib/apiFetch"'));
    assert.ok(updateRoleAction.includes("apiFetch("));
    assert.ok(!/credentials\s*:\s*"(omit|same-origin)"/.test(updateRoleAction));
    assert.ok(deleteAction.includes("apiFetch("));
    assert.ok(!/credentials\s*:\s*"(omit|same-origin)"/.test(deleteAction));
  });

  it("requires current administrator authorization, batch scope, role protection, and count/snapshot confirmation to delete imported users (AR-10)", async () => {
    let deletes = 0;
    const deletedWheres: unknown[] = [];
    let batchRows: {
      id: number;
      student_id?: string | null;
      lecturer_code?: string | null;
      name?: string;
      email?: string;
      binusian_id?: string | null;
      role: string;
      major_code?: string | null;
      major_codes?: string | null;
      import_batch_id: string;
      created_at?: Date;
    }[] = [
      { id: 10, role: "Lecturer", import_batch_id: "batch-1" },
      { id: 11, role: "Lecturer", import_batch_id: "batch-1" },
      { id: 12, role: "Student", import_batch_id: "batch-1" },
      { id: 13, role: "Admin", import_batch_id: "batch-1" },
    ];
    stub(prisma.user, "findMany", async (args?: { where?: Record<string, unknown> }) => {
      const roleFilter = args?.where?.role as { in?: string[]; notIn?: string[] } | undefined;
      if (roleFilter?.in) {
        return batchRows.filter((row) => roleFilter.in!.includes(row.role));
      }
      if (roleFilter?.notIn) {
        return batchRows.filter((row) => !roleFilter.notIn!.includes(row.role));
      }
      return batchRows;
    });
    stub(prisma.user, "deleteMany", async (args: { where: Record<string, unknown> }) => {
      deletes += 1;
      deletedWheres.push(args.where);
      const idFilter = args.where.id as { in?: number[] } | undefined;
      const roleFilter = args.where.role as { in?: string[] } | undefined;
      const before = batchRows.length;
      batchRows = batchRows.filter((row) => {
        const matchesRole = !roleFilter?.in || roleFilter.in.includes(row.role);
        const matchesId = !idFilter?.in || idFilter.in.includes(row.id);
        return !(matchesRole && matchesId);
      });
      return { count: before - batchRows.length };
    });
    stub(prisma, "$transaction", async (fn: (tx: typeof prisma) => unknown) => fn(prisma));

    const unauthenticated = await request(app)
      .delete("/api/user/admin/users")
      .send({ import_batch_id: "batch-1" });
    const lecturer = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${lecturerToken}`)
      .send({ import_batch_id: "batch-1" });

    assert.equal(unauthenticated.status, 401);
    assert.equal(lecturer.status, 403);
    assert.equal(deletes, 0);

    // Unscoped requests are refused with a clean non-doubled message.
    const unscoped = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    assert.equal(unscoped.status, 400);
    assert.equal(deletes, 0);

    // Preview returns non-privileged count, role breakdown, excluded privileged roles, and snapshot token.
    const preview = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ import_batch_id: "batch-1" });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.data.confirmed, false);
    assert.equal(preview.body.data.matchingCount, 3);
    assert.equal(typeof preview.body.data.snapshotToken, "string");
    assert.deepEqual(preview.body.data.roleCounts, { Lecturer: 2, Student: 1 });
    assert.deepEqual(preview.body.data.excludedPrivilegedCounts, { Admin: 1 });
    assert.deepEqual(preview.body.data.scope, { import_batch_id: "batch-1" });
    assert.equal(deletes, 0);
    const snapshotToken = preview.body.data.snapshotToken as string;

    // Preview with includeRows returns matching non-privileged accounts without credentials.
    batchRows = [
      {
        id: 20,
        student_id: "2501959296",
        lecturer_code: null,
        name: "José",
        email: "jose@example.com",
        binusian_id: null,
        role: "Student",
        major_code: "CS",
        major_codes: null,
        import_batch_id: "batch-1",
        created_at: new Date("2026-12-14T00:00:00Z"),
      },
      { id: 21, role: "Admin", import_batch_id: "batch-1" },
    ];
    const previewWithRows = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ import_batch_id: "batch-1", confirm: false, includeRows: true });
    assert.equal(previewWithRows.status, 200);
    assert.equal(previewWithRows.body.data.matchingCount, 1);
    assert.equal(previewWithRows.body.data.rows.length, 1);
    assert.deepEqual(previewWithRows.body.data.roleCounts, { Student: 1 });
    assert.deepEqual(previewWithRows.body.data.excludedPrivilegedCounts, { Admin: 1 });
    assert.ok(!("password" in previewWithRows.body.data.rows[0]));
    assert.ok(!("credential_version" in previewWithRows.body.data.rows[0]));

    // Restore 3 removable + 1 Admin for confirm tests.
    batchRows = [
      { id: 10, role: "Lecturer", import_batch_id: "batch-1" },
      { id: 11, role: "Lecturer", import_batch_id: "batch-1" },
      { id: 12, role: "Student", import_batch_id: "batch-1" },
      { id: 13, role: "Admin", import_batch_id: "batch-1" },
    ];

    // Confirm without expectedCount is rejected with a clean non-doubled message.
    const missingCount = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ import_batch_id: "batch-1", confirm: true, expectedSnapshotToken: snapshotToken });
    assert.equal(missingCount.status, 400);
    assert.deepEqual(missingCount.body.errors, [
      "expectedCount is required when confirm is true",
    ]);
    assert.equal(deletes, 0);

    // Confirm without expectedSnapshotToken is also rejected with 400.
    const missingToken = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ import_batch_id: "batch-1", confirm: true, expectedCount: 3 });
    assert.equal(missingToken.status, 400);
    assert.deepEqual(missingToken.body.errors, [
      "expectedSnapshotToken is required when confirm is true",
    ]);
    assert.equal(deletes, 0);

    // Mismatched expectedCount fails with 409 and deletes nothing.
    const mismatch = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        import_batch_id: "batch-1",
        confirm: true,
        expectedCount: 2,
        expectedSnapshotToken: snapshotToken,
      });
    assert.equal(mismatch.status, 409);
    assert.equal(deletes, 0);

    // ABA swap (same count 3, different row IDs) fails with 409 when expectedSnapshotToken is stale.
    const staleSnapshot = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        import_batch_id: "batch-1",
        confirm: true,
        expectedCount: 3,
        expectedSnapshotToken: "0000000000000000000000000000000000000000000000000000000000000000",
      });
    assert.equal(staleSnapshot.status, 409);
    assert.match(staleSnapshot.body.errors, /Matching rows changed since preview/);
    assert.equal(deletes, 0);

    // Confirmed delete with matching expectedCount and snapshotToken removes only Lecturer/Student rows and leaves Admin intact.
    const confirmed = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        import_batch_id: "batch-1",
        confirm: true,
        expectedCount: 3,
        expectedSnapshotToken: snapshotToken,
      });
    assert.equal(confirmed.status, 200);
    assert.deepEqual(confirmed.body.data, {
      confirmed: true,
      matchingCount: 3,
      deletedCount: 3,
      roleCounts: { Lecturer: 2, Student: 1 },
      excludedPrivilegedCounts: { Admin: 1 },
      scope: { import_batch_id: "batch-1" },
    });
    assert.equal(deletes, 2);
    assert.deepEqual(deletedWheres[0], {
      import_batch_id: "batch-1",
      role: { in: ["Lecturer", "Student"] },
      id: { in: [10, 11, 12] },
    });
    assert.deepEqual(deletedWheres[1], {
      import_batch_id: "batch-1",
      role: { in: ["Lecturer", "Student"] },
      id: { not: adminAccount.id },
    });
    assert.deepEqual(batchRows.map((row) => row.role), ["Admin"]);

    // If previewed Lecturers were deleted concurrently and only Admin remains,
    // confirming with the stale count returns 409 (refresh count) rather than 403.
    const staleAfterConcurrentDelete = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        import_batch_id: "batch-1",
        confirm: true,
        expectedCount: 3,
        expectedSnapshotToken: snapshotToken,
      });
    assert.equal(staleAfterConcurrentDelete.status, 409);
    assert.match(staleAfterConcurrentDelete.body.errors, /Expected 3 matching rows, but found 0/);

    // Attempting to confirm-delete a batch containing only privileged accounts (expectedCount: 0) returns 403.
    const emptyPreview = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ import_batch_id: "batch-1" });
    assert.equal(emptyPreview.status, 200);
    assert.equal(emptyPreview.body.data.matchingCount, 0);
    const privilegedOnly = await request(app)
      .delete("/api/user/admin/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        import_batch_id: "batch-1",
        confirm: true,
        expectedCount: 0,
        expectedSnapshotToken: emptyPreview.body.data.snapshotToken,
      });
    assert.equal(privilegedOnly.status, 403);
    assert.match(privilegedOnly.body.errors, /Privileged accounts/);

    // GET /user/admin/user-import-batches uses groupBy ordered newest-first with a cap of 50.
    let groupByArgs: Record<string, unknown> | undefined;
    stub(prisma.user, "groupBy", async (args: Record<string, unknown>) => {
      groupByArgs = args;
      return [
        { import_batch_id: "batch-newest" },
        { import_batch_id: "batch-older" },
      ];
    });
    const batchesRes = await request(app)
      .get("/api/user/admin/user-import-batches")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(batchesRes.status, 200);
    assert.deepEqual(batchesRes.body.data, {
      importBatchIds: ["batch-newest", "batch-older"],
    });
    assert.equal(groupByArgs?.take, 50);
    assert.deepEqual(groupByArgs?.orderBy, [
      { _max: { created_at: "desc" } },
      { _max: { id: "desc" } },
    ]);
  });

  it("accepts only positive integer JSON numbers for the target user ID", async () => {
    let writes = 0;
    stub(prisma.user, "update", async () => {
      writes += 1;
      return { id: 2, email: "user@example.com", name: "User" };
    });

    for (const id of [true, [2], "2", 0, -1, 1.5, null]) {
      const response = await request(app)
        .post("/api/user/admin/set-password")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ id, password: "reset-password" });
      assert.equal(response.status, 400, `id=${JSON.stringify(id)} should be rejected`);
    }

    assert.equal(writes, 0);
  });

  it("returns 404 without exposing Prisma errors when the target user is missing", async () => {
    stub(prisma.user, "update", async () => {
      throw new Prisma.PrismaClientKnownRequestError(
        "Record not found at C:\\server\\secret\\database.ts",
        { code: "P2025", clientVersion: "test" }
      );
    });

    const response = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: 99, password: "reset-password" });

    assert.equal(response.status, 404);
    assert.equal(response.body.errors, "User not found.");
    assert.equal(JSON.stringify(response.body).includes("C:\\server"), false);
  });

  it("revokes existing local sessions when an administrator resets that account's password", async () => {
    let updates = 0;
    stub(prisma.user, "update", async ({ where }: { where: { id: number } }) => {
      updates += 1;
      if (where.id === victimAdmin.id) victimCredentialVersion += 1;
      return { id: where.id, email: "victim@example.com", name: "Victim" };
    });

    const reset = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: victimAdmin.id, password: "recovery-password" });
    assert.equal(reset.status, 200);
    assert.equal(victimCredentialVersion, 1);

    const refresh = await request(app)
      .post("/api/auth/login-local/role")
      .set("Authorization", `Bearer ${victimToken}`)
      .send({ role: "Lecturer" });
    const secondReset = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${victimToken}`)
      .send({ id: adminAccount.id, password: "attacker-password" });

    assert.equal(refresh.status, 401);
    assert.equal(secondReset.status, 401);
    assert.equal(updates, 1);
  });

  it("returns 409 without exposing Prisma errors for duplicate user identities", async () => {
    stub(prisma.user, "create", async () => {
      throw new Prisma.PrismaClientKnownRequestError(
        "Duplicate at C:\\server\\secret\\database.ts",
        { code: "P2002", clientVersion: "test", meta: { target: ["email"] } }
      );
    });

    const response = await request(app)
      .post("/api/user/admin/insert-user")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        lecturer_code: "D501",
        email: "existing@example.com",
        name: "Lecturer",
        role: "Lecturer",
        password: "initial-password",
      });

    assert.equal(response.status, 409);
    assert.equal(response.body.errors, "A user with this email or lecturer code already exists.");
    assert.equal(JSON.stringify(response.body).includes("C:\\server"), false);
  });

  it("creates HoP users and major links in one nested operation", async () => {
    let createArgs: unknown;
    stub(prisma.user, "create", async (args: unknown) => {
      createArgs = args;
      return {
        id: 12,
        lecturer_code: "D501",
        email: "hop@example.com",
        name: "Head",
        role: "HoP",
      };
    });

    const response = await request(app)
      .post("/api/user/admin/insert-user")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        lecturer_code: "D501",
        email: "hop@example.com",
        name: "Head",
        role: "HoP",
        password: "initial-password",
        major_ids: ["3", "7"],
      });

    assert.equal(response.status, 200);
    const data = (createArgs as {
      data: { hopMajors: { create: { major: { connect: { id: number } } }[] } };
    }).data;
    assert.deepEqual(
      data.hopMajors.create.map(({ major }) => major.connect.id),
      [3, 7]
    );
  });

  it("rejects malformed or duplicate HoP major IDs before creating an account", async () => {
    let creates = 0;
    stub(prisma.user, "create", async () => {
      creates += 1;
      return {};
    });

    for (const major_ids of [["not-a-number"], ["0"], ["1", "1"]]) {
      const response = await request(app)
        .post("/api/user/admin/insert-user")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          lecturer_code: "D501",
          email: "hop@example.com",
          name: "Head",
          role: "HoP",
          password: "initial-password",
          major_ids,
        });
      assert.equal(response.status, 400);
    }

    assert.equal(creates, 0);
  });

  it("rolls back HoP creation if a connected major does not exist", async () => {
    let creates = 0;
    let relationWrites = 0;
    stub(prisma.user, "create", async () => {
      creates += 1;
      throw new Prisma.PrismaClientKnownRequestError(
        "Missing related record at C:\\server\\secret\\database.ts",
        { code: "P2025", clientVersion: "test" }
      );
    });
    stub(prisma.hoPMajor, "createMany", async () => {
      relationWrites += 1;
      return { count: 1 };
    });

    const response = await request(app)
      .post("/api/user/admin/insert-user")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        lecturer_code: "D501",
        email: "hop@example.com",
        name: "Head",
        role: "HoP",
        password: "initial-password",
        major_ids: ["999"],
      });

    assert.equal(response.status, 400);
    assert.equal(response.body.errors, "One or more major IDs are invalid.");
    assert.equal(JSON.stringify(response.body).includes("C:\\server"), false);
    assert.equal(creates, 1);
    assert.equal(relationWrites, 0);
  });

  it("restricts credential creation and resets to administrators", async () => {
    let writes = 0;
    stub(prisma.user, "create", async () => {
      writes += 1;
      return {};
    });
    stub(prisma.user, "update", async () => {
      writes += 1;
      return {};
    });

    const createWithoutSession = await request(app)
      .post("/api/user/admin/insert-user")
      .send({
        lecturer_code: "D501",
        email: "lecturer@example.com",
        name: "Lecturer",
        role: "Lecturer",
        password: "initial-password",
      });
    const resetAsLecturer = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${lecturerToken}`)
      .send({ id: 12, password: "reset-password" });

    assert.equal(createWithoutSession.status, 401);
    assert.equal(resetAsLecturer.status, 403);
    assert.equal(writes, 0);
  });

  it("denies credential writes and role changes to a demoted administrator", async () => {
    currentAdmin = { ...adminAccount, role: "Lecturer" };
    let writes = 0;
    stub(prisma.user, "create", async () => {
      writes += 1;
      return {};
    });
    stub(prisma.user, "update", async () => {
      writes += 1;
      return {};
    });

    const reset = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: 12, password: "reset-password" });
    const roleChange = await request(app)
      .patch("/api/user/admin/update-role")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: "12", role: "Admin" });
    const create = await request(app)
      .post("/api/user/admin/insert-user")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        lecturer_code: "D501",
        email: "lecturer@example.com",
        name: "Lecturer",
        role: "Lecturer",
        password: "initial-password",
      });

    assert.equal(reset.status, 401);
    assert.equal(roleChange.status, 401);
    assert.equal(create.status, 401);
    assert.equal(writes, 0);
  });

  it("denies credential writes and role changes when the administrator was deleted", async () => {
    currentAdmin = null;
    let writes = 0;
    stub(prisma.user, "create", async () => {
      writes += 1;
      return {};
    });
    stub(prisma.user, "update", async () => {
      writes += 1;
      return {};
    });

    const reset = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: 12, password: "reset-password" });
    const roleChange = await request(app)
      .patch("/api/user/admin/update-role")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: "12", role: "Admin" });

    assert.equal(reset.status, 401);
    assert.equal(roleChange.status, 401);
    assert.equal(writes, 0);
  });

  it("requires current administrator authorization to change roles", async () => {
    let writes = 0;
    stub(prisma.user, "update", async () => {
      writes += 1;
      return { id: 12, role: "Admin" };
    });

    const unauthenticated = await request(app)
      .patch("/api/user/admin/update-role")
      .send({ id: "12", role: "Admin" });
    const lecturer = await request(app)
      .patch("/api/user/admin/update-role")
      .set("Authorization", `Bearer ${lecturerToken}`)
      .send({ id: "12", role: "Admin" });

    assert.equal(unauthenticated.status, 401);
    assert.equal(lecturer.status, 403);
    assert.equal(writes, 0);
  });

  it("rejects weak passwords before writing credentials", async () => {
    let writes = 0;
    stub(prisma.user, "create", async () => {
      writes += 1;
      return {};
    });
    stub(prisma.user, "update", async () => {
      writes += 1;
      return {};
    });

    const createResponse = await request(app)
      .post("/api/user/admin/insert-user")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        lecturer_code: "D501",
        email: "lecturer@example.com",
        name: "Lecturer",
        role: "Lecturer",
        password: "short",
      });
    const resetResponse = await request(app)
      .post("/api/user/admin/set-password")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ id: 12, password: "short" });

    assert.equal(createResponse.status, 400);
    assert.equal(resetResponse.status, 400);
    assert.equal(writes, 0);
  });
});
