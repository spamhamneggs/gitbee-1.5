import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "local-auth-route-test-secret";
process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
process.env.COOKIE_NAME = "gitbee_token";
const { prisma } = await import("../api/prisma/client.js");
const { default: authRoutes } = await import("../api/routes/auth/authRoutes.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");
const { hashPassword, verifyPassword } = await import("../api/utils/auth/password.js");
const { RoleMiddleware } = await import("../api/middlewares/roleMiddleware.js");

const originalPassword = "original-password";
const originalHash = await hashPassword(originalPassword);
const staff = {
  id: 1, email: "staff@example.com", name: "Staff", role: "Admin",
  user_type: null as string | null, student_id: "2702000001",
  lecturer_code: "D5001", binusian_id: "BN1", credential_version: 0,
};
let user = { ...staff };
let credentialVersion = 0;
let passwordHash = originalHash;
let credentialReads = 0;
let passwordWrites = 0;
let claimedId = 0;
const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());
app.use("/auth", authRoutes);
app.get("/lecturer", RoleMiddleware("Lecturer"), (_req, res) => res.sendStatus(200));

const session = () => `gitbee_token=${createLocalToken({ ...user, credential_version: credentialVersion }).token}`;
const change = (currentPassword: string, ip = "192.0.2.1", cookie = session()) =>
  request(app).post("/auth/change-password").set("Cookie", cookie)
    .set("X-Forwarded-For", ip)
    .send({ currentPassword, newPassword: "replacement-password", email: `attacker${claimedId}@example.com`, userId: ++claimedId });

const restores: (() => void)[] = [];
function stub<T extends object>(target: T, key: keyof T, value: unknown) {
  const object = target as Record<keyof T, unknown>;
  const original = object[key];
  object[key] = value;
  restores.push(() => { object[key] = original; });
}

beforeEach(() => {
  user = { ...staff };
  credentialVersion = 0;
  passwordHash = originalHash;
  credentialReads = 0;
  passwordWrites = 0;
  stub(prisma.user, "findUnique", async () => ({ ...user, credential_version: credentialVersion }));
  stub(prisma, "$queryRaw", async () => {
    credentialReads += 1;
    return [{ password: passwordHash }];
  });
  stub(prisma.user, "update", async ({ data }: { data: { password: string; credential_version: { increment: number } } }) => {
    passwordHash = data.password;
    credentialVersion += data.credential_version.increment;
    passwordWrites += 1;
    return user;
  });
});
afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
});

describe("local authentication routes", () => {
  it("keeps local login and role switching independent of Microsoft SSO configuration", async () => {
    const env = process.env as Record<string, string | undefined>;
    const previousNodeEnv = env.NODE_ENV;
    const previousEnableLocalLogin = env.ENABLE_LOCAL_LOGIN;
    const previousTenantId = env.MICROSOFT_TENANT_ID;
    const previousClientId = env.MICROSOFT_CLIENT_ID;

    try {
      env.NODE_ENV = "development";
      env.ENABLE_LOCAL_LOGIN = "true";
      for (const [tenantId, clientId] of [
        [undefined, undefined],
        ["   ", "not-a-client-id"],
      ]) {
        if (tenantId === undefined) delete env.MICROSOFT_TENANT_ID;
        else env.MICROSOFT_TENANT_ID = tenantId;
        if (clientId === undefined) delete env.MICROSOFT_CLIENT_ID;
        else env.MICROSOFT_CLIENT_ID = clientId;

        const login = await request(app).post("/auth/login-local")
          .send({ email: staff.email, password: originalPassword });
        assert.equal(login.status, 200);
        const cookie = login.headers["set-cookie"]![0]!.split(";")[0]!;
        const switched = await request(app).post("/auth/login-local/role")
          .set("Cookie", cookie)
          .send({ role: "Lecturer" });
        assert.equal(switched.status, 200);
        assert.equal(switched.body.data.ActiveRole, "Lecturer");
      }
    } finally {
      if (previousNodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = previousNodeEnv;
      if (previousEnableLocalLogin === undefined) delete env.ENABLE_LOCAL_LOGIN;
      else env.ENABLE_LOCAL_LOGIN = previousEnableLocalLogin;
      if (previousTenantId === undefined) delete env.MICROSOFT_TENANT_ID;
      else env.MICROSOFT_TENANT_ID = previousTenantId;
      if (previousClientId === undefined) delete env.MICROSOFT_CLIENT_ID;
      else env.MICROSOFT_CLIENT_ID = previousClientId;
    }
  });

  it("never grants Lecturer access to an explicit Student with a blank or unknown type", async () => {
    user = { ...staff, id: 10, role: "Student", email: "student@example.com" };
    for (const type of ["", " ", "unknown", "staff", "student", null]) {
      user.user_type = type;
      const response = await request(app).post("/auth/login-local")
        .send({ email: user.email, password: originalPassword });
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data.Role, ["Student"]);
      assert.equal(response.body.data.nim, user.student_id);
      const cookie = response.headers["set-cookie"]![0]!;
      const claims = jwt.verify(cookie.split(";")[0]!.slice("gitbee_token=".length), process.env.JWT_SECRET!);
      assert.equal(typeof claims, "object");
      assert.equal((claims as jwt.JwtPayload).activeRole, "Student");
      assert.equal((await request(app).get("/lecturer").set("Cookie", cookie)).status, 403);
    }
  });

  it("rejects oversized identifiers quickly without stalling when local login is disabled in production", async () => {
    const env = process.env as Record<string, string | undefined>;
    const prevNodeEnv = env.NODE_ENV;
    const prevEnableLocal = env.ENABLE_LOCAL_LOGIN;
    const oversizedIdentifier = "1".repeat(2 * 1024 * 1024);

    try {
      env.NODE_ENV = "production";
      delete env.ENABLE_LOCAL_LOGIN;

      const startedAt = performance.now();
      const response = await request(app)
        .post("/auth/login-local")
        .set("X-Forwarded-For", "198.51.100.251")
        .send({ identifier: oversizedIdentifier, password: originalPassword });
      const elapsedMs = performance.now() - startedAt;

      assert.equal(response.status, 404);
      assert.equal(credentialReads, 0);
      assert.ok(elapsedMs < 500, `Expected fast rejection, took ${elapsedMs.toFixed(1)}ms`);
    } finally {
      if (prevNodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = prevNodeEnv;
      if (prevEnableLocal === undefined) delete env.ENABLE_LOCAL_LOGIN;
      else env.ENABLE_LOCAL_LOGIN = prevEnableLocal;
    }
  });

  it("limits password guesses by verified user ID across IPs and attacker-supplied identities", async () => {
    user.id = 20;
    const cookie = session();
    for (let index = 0; index < 5; index += 1) {
      assert.equal((await change("wrong", `192.0.2.${index + 10}`, cookie)).status, 401);
    }
    const response = await change(originalPassword, "192.0.2.99", cookie);
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers["retry-after"]) > 0);
    assert.equal(credentialReads, 5);
    assert.equal(passwordWrites, 0);
    assert.equal(passwordHash, originalHash);
  });

  it("refuses to issue a local session for an unrecognized staff classification", async () => {
    for (const user_type of ["", "unknown"]) {
      user.user_type = user_type;
      const response = await request(app).post("/auth/login-local")
        .send({ email: user.email, password: originalPassword });
      assert.equal(response.status, 403);
      assert.equal(response.headers["set-cookie"], undefined);
    }
  });

  it("limits password guesses by IP across verified accounts", async () => {
    for (let index = 0; index < 20; index += 1) {
      user.id = 100 + index;
      assert.equal((await change("wrong", "198.51.100.1")).status, 401);
    }
    user.id = 200;
    assert.equal((await change(originalPassword, "198.51.100.1")).status, 429);
    assert.equal(credentialReads, 20);
    assert.equal(passwordWrites, 0);
  });

  it("changes a password with a verified bearer session and does not count successes as failures", async () => {
    user.id = 30;
    let updatedCookie: string | undefined;
    for (let index = 0; index < 6; index += 1) {
      const call = request(app).post("/auth/change-password")
        .set("X-Forwarded-For", "203.0.113.1");
      if (updatedCookie) {
        call.set("Cookie", updatedCookie);
      } else {
        call.set("Authorization", `Bearer ${createLocalToken({ ...user, credential_version: credentialVersion }).token}`);
      }
      const response = await call
        .send({ currentPassword: index === 0 ? originalPassword : "replacement-password", newPassword: "replacement-password" });
      assert.equal(response.status, 200);
      assert.ok(response.headers["set-cookie"]?.length);
      updatedCookie = response.headers["set-cookie"]![0]!.split(";")[0]!;
    }
    assert.equal(passwordWrites, 6);
    assert.equal(await verifyPassword("replacement-password", passwordHash), true);
    assert.equal(await verifyPassword(originalPassword, passwordHash), false);
  });

  it("invalidates local sessions after changing the password", async () => {
    const staleCookie = session();
    const response = await change(originalPassword, "192.0.2.77", staleCookie);
    assert.equal(response.status, 200);
    assert.equal(credentialVersion, 1);

    const refresh = await request(app)
      .post("/auth/login-local/role")
      .set("Cookie", staleCookie)
      .send({ role: "Lecturer" });
    assert.equal(refresh.status, 401);

    const refreshedCookie = response.headers["set-cookie"]![0]!.split(";")[0]!;
    const renewedSession = await request(app)
      .post("/auth/login-local/role")
      .set("Cookie", refreshedCookie)
      .send({ role: "Lecturer" });
    assert.equal(renewedSession.status, 200);
  });

  it("rejects missing, forged, and non-local sessions before reading credentials", async () => {
    for (const token of ["", jwt.sign({ userId: 1 }, "forged"), jwt.sign({ email: staff.email }, process.env.JWT_SECRET!), jwt.sign({ userId: "1" }, process.env.JWT_SECRET!)]) {
      const response = await request(app).post("/auth/change-password")
        .set("Authorization", `Bearer ${token}`)
        .send({ currentPassword: originalPassword, newPassword: "replacement-password" });
      assert.equal(response.status, 401);
    }
    assert.equal(credentialReads, 0);
    assert.equal(passwordWrites, 0);
  });

  it("serves the legacy role-switch contract and rejects stale membership", async () => {
    for (const role of ["Admin", "SCC", "HoP"]) {
      user = { ...staff, role };
      const response = await request(app).post("/auth/login-local/role")
        .set("Cookie", session()).send({ role: "Lecturer" });
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data, {
        nim: "D5001", Name: "STAFF", Email: staff.email,
        Role: [role, "Lecturer"], ActiveRole: "Lecturer", MicrosoftToken: "",
        session: {
          nim: "D5001", name: "STAFF", email: staff.email,
          roles: [role, "Lecturer"], activeRole: "Lecturer", authMethod: "local",
        },
      });
      const cookie = response.headers["set-cookie"]![0]!;
      const claims = jwt.verify(cookie.split(";")[0]!.slice("gitbee_token=".length), process.env.JWT_SECRET!) as jwt.JwtPayload;
      assert.equal(claims.activeRole, "Lecturer");
      assert.equal(claims.nim, "D5001");
      const back = await request(app).post("/auth/login-local/role").set("Cookie", cookie).send({ role });
      assert.equal(back.status, 200);
      assert.equal(back.body.data.ActiveRole, role);
    }
    const staleCookie = session();
    user = { ...staff, role: "Student", user_type: "student" };
    assert.equal((await request(app).post("/auth/login-local/role").set("Cookie", staleCookie).send({ role: "Lecturer" })).status, 401);
    assert.equal((await request(app).post("/auth/login-local/role").set("Cookie", staleCookie).send({ role: "Admin" })).status, 401);
  });

  it("rejects invalid role-switch sessions, unknown roles, malformed input, and deleted users", async () => {
    for (const token of ["", jwt.sign({ userId: 1 }, "forged"), jwt.sign({ email: staff.email }, process.env.JWT_SECRET!)]) {
      assert.equal((await request(app).post("/auth/login-local/role").set("Authorization", `Bearer ${token}`).send({ role: "Lecturer" })).status, 401);
    }
    assert.equal((await request(app).post("/auth/login-local/role").set("Cookie", session()).send({ role: "Student" })).status, 403);
    assert.equal((await request(app).post("/auth/login-local/role").set("Cookie", session()).send({})).status, 400);
    stub(prisma.user, "findUnique", async () => null);
    assert.equal((await request(app).post("/auth/login-local/role").set("Cookie", session()).send({ role: "Lecturer" })).status, 401);
    assert.equal(credentialReads, 0);
  });

  it("limits password guesses by account across IPs when credentials are sent as identifier", async () => {
    user = { ...staff, id: 40, email: "throttled@example.com", lecturer_code: "D5040" };
    stub(prisma.user, "findFirst", async () => ({ ...user, credential_version: credentialVersion }));

    // 1. Email supplied via `identifier` shares the same normalized bucket as `email`
    for (let index = 0; index < 5; index += 1) {
      const attempt = await request(app)
        .post("/auth/login-local")
        .set("X-Forwarded-For", `198.51.100.${index + 10}`)
        .send({ identifier: "  Throttled@Example.COM ", password: "wrong-password" });
      assert.equal(attempt.status, 401);
    }
    const blockedEmail = await request(app)
      .post("/auth/login-local")
      .set("X-Forwarded-For", "198.51.100.99")
      .send({ email: user.email, password: originalPassword });
    assert.equal(blockedEmail.status, 429);
    assert.ok(Number(blockedEmail.headers["retry-after"]) > 0);
    assert.equal(credentialReads, 5);

    // 2. Non-email identifiers (NIM and case-insensitive lecturer code) are also throttled per account across IPs
    user = { ...staff, id: 41, email: "throttled41@example.com", lecturer_code: "D5040" };
    credentialReads = 0;
    for (let index = 0; index < 5; index += 1) {
      const attempt = await request(app)
        .post("/auth/login-local")
        .set("X-Forwarded-For", `203.0.113.${index + 10}`)
        .send({ identifier: index % 2 === 0 ? "D5040" : " d5040 ", password: "wrong-password" });
      assert.equal(attempt.status, 401);
    }
    const blockedCode = await request(app)
      .post("/auth/login-local")
      .set("X-Forwarded-For", "203.0.113.99")
      .send({ identifier: "D5040", password: originalPassword });
    assert.equal(blockedCode.status, 429);
    assert.ok(Number(blockedCode.headers["retry-after"]) > 0);
    assert.equal(credentialReads, 5);
  });

  it("rejects non-ASCII digit spellings and shares the normalized lockout bucket", async () => {
    user = { ...staff, id: 50, email: "student50@example.com", student_id: "2702000050" };
    stub(prisma.user, "findFirst", async () => ({ ...user, credential_version: credentialVersion }));

    for (const nonAscii of [
      "\u0662\u0667\u0660\u0662\u0660\u0660\u0660\u0660\u0665\u0661",
      "\u0968\u096d\u0966\u0968\u0966\u0966\u0966\u0966\u096b\u0961",
      "student\u0665\u0661@example.com",
    ]) {
      const bad = await request(app)
        .post("/auth/login-local")
        .set("X-Forwarded-For", "198.51.100.201")
        .send({ identifier: nonAscii, password: originalPassword });
      assert.equal(bad.status, 400);
    }
    assert.equal(credentialReads, 0);

    for (let index = 0; index < 5; index += 1) {
      const attempt = await request(app)
        .post("/auth/login-local")
        .set("X-Forwarded-For", `198.51.100.${index + 210}`)
        .send({ identifier: "2702000050", password: "wrong-password" });
      assert.equal(attempt.status, 401);
    }
    const bypassAttempt = await request(app)
      .post("/auth/login-local")
      .set("X-Forwarded-For", "198.51.100.250")
      .send({
        identifier: "\u0662\u0667\u0660\u0662\u0660\u0660\u0660\u0660\u0665\u0660",
        password: originalPassword,
      });
    assert.equal(bypassAttempt.status, 429);
    assert.equal(credentialReads, 5);
  });

  it("accepts ASCII lecturer codes containing hyphens such as WB23-1", async () => {
    user = { ...staff, id: 45, email: "wb23@example.com", lecturer_code: "WB23-1" };
    stub(prisma.user, "findFirst", async () => ({ ...user, credential_version: credentialVersion }));

    const response = await request(app)
      .post("/auth/login-local")
      .set("X-Forwarded-For", "198.51.100.180")
      .send({ identifier: "WB23-1", password: originalPassword });

    assert.equal(response.status, 200);
    assert.equal(response.body.data.nim, "WB23-1");
  });

  it("shares the account lockout bucket across email and NIM/lecturer code for the same user", async () => {
    user = { ...staff, id: 60, role: "Student", email: "student60@example.com", student_id: "2702000060" };
    stub(prisma.user, "findUnique", async () => ({ ...user, credential_version: credentialVersion }));
    stub(prisma.user, "findFirst", async () => ({ ...user, credential_version: credentialVersion }));

    for (let index = 0; index < 5; index += 1) {
      const attempt = await request(app)
        .post("/auth/login-local")
        .set("X-Forwarded-For", `198.51.100.${index + 120}`)
        .send({ identifier: user.email, password: "wrong-password" });
      assert.equal(attempt.status, 401);
    }

    const nimAttempt = await request(app)
      .post("/auth/login-local")
      .set("X-Forwarded-For", "198.51.100.150")
      .send({ identifier: user.student_id, password: originalPassword });

    assert.equal(nimAttempt.status, 429);
    assert.ok(Number(nimAttempt.headers["retry-after"]) > 0);
  });
});
