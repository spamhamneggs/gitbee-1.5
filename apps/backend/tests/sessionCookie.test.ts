// Task 5.9: the session cookie is httpOnly, secure and sameSite=lax wherever
// it's set or cleared, has one name end to end, and the session token never
// carries the Microsoft token (GB-04, AR-02).
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import { generateKeyPair, SignJWT } from "jose";
import request from "supertest";

process.env.JWT_SECRET = "session-cookie-test-secret";
process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
delete process.env.COOKIE_NAME;
delete process.env.COOKIE_SECURE;
const { prisma } = await import("../api/prisma/client.js");
const { createAuthRoutes } = await import("../api/routes/auth/authRoutes.js");
const { createLocalToken, verifyMicrosoftIdToken } = await import("../api/utils/auth/auth.js");
const { checkSessionCookieConfig } = await import("../api/utils/auth/sessionCookie.js");
const { hashPassword } = await import("../api/utils/auth/password.js");

// A Microsoft sign-in verified the way task 5.8 does it, against a local key.
const microsoftTenantId = "11111111-2222-4333-8444-555555555555";
const microsoftClientId = "session-cookie-client-id";
const { privateKey, publicKey } = await generateKeyPair("RS256");
const authRoutes = createAuthRoutes((token) => verifyMicrosoftIdToken(token, {
    tenantId: microsoftTenantId,
    clientId: microsoftClientId,
    jwks: async () => publicKey,
}));

const password = "correct-horse-battery";
const passwordHash = await hashPassword(password);
const account = {
    id: 7, email: "staff@example.com", name: "Staff", role: "Admin", user_type: null as string | null,
    student_id: null as string | null, binusian_id: "BN7", lecturer_code: "D5007", credential_version: 0,
    microsoft_tenant_id: microsoftTenantId, microsoft_subject: "session-cookie-subject",
};
const microsoftToken = await new SignJWT({
    tid: microsoftTenantId, oid: account.microsoft_subject, sub: account.microsoft_subject, acct: 0,
    preferred_username: account.email, name: "Staff",
})
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(`https://login.microsoftonline.com/${microsoftTenantId}/v2.0`)
    .setAudience(microsoftClientId)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);

const app = express();
app.use(express.json(), cookieParser());
app.use("/auth", authRoutes);

const restores: (() => void)[] = [];
function stub<T extends object>(target: T, key: keyof T, value: unknown) {
    const object = target as Record<keyof T, unknown>;
    const original = object[key];
    object[key] = value;
    restores.push(() => { object[key] = original; });
}
function setEnv(name: string, value: string | undefined) {
    const original = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    restores.push(() => {
        if (original === undefined) delete process.env[name];
        else process.env[name] = original;
    });
}

beforeEach(() => {
    stub(prisma.user, "findUnique", async () => ({ ...account }));
    stub(prisma.user, "findFirst", async () => ({ ...account }));
    stub(prisma.user, "update", async () => ({ ...account }));
    stub(prisma.user, "upsert", async () => ({ ...account }));
    stub(prisma, "$queryRaw", async () => [{ password: passwordHash }]);
});
afterEach(() => {
    for (const restore of restores.splice(0).reverse()) restore();
});
after(async () => prisma.$disconnect());

/** The one Set-Cookie line for `name`, split into its attributes. */
function sessionCookie(response: request.Response, name = "gitbee_token") {
    const raw = ([] as string[]).concat(response.headers["set-cookie"] ?? []);
    const lines = raw.filter((cookie) => cookie.startsWith(`${name}=`));
    assert.equal(lines.length, 1, `expected one ${name} cookie in ${JSON.stringify(raw)}`);
    const [pair, ...attributes] = lines[0]!.split(/;\s*/);
    return {
        value: pair!.slice(name.length + 1),
        attributes: attributes.map((attribute) => attribute.toLowerCase()),
        expires: new Date(attributes.find((attribute) => /^expires=/i.test(attribute))?.slice(8) ?? NaN),
    };
}
const assertHardened = (cookie: ReturnType<typeof sessionCookie>, label: string) => {
    for (const attribute of ["httponly", "secure", "samesite=lax", "path=/"]) {
        assert.ok(cookie.attributes.includes(attribute), `${label}: missing ${attribute} in ${cookie.attributes.join("; ")}`);
    }
};
const claims = (token: string) => jwt.verify(token, process.env.JWT_SECRET!) as jwt.JwtPayload;
const localCookie = () => `gitbee_token=${createLocalToken(account).token}`;
/** A session as main signed it before 5.9: same claims plus an empty Microsoft-token claim. */
const pre59Token = (extra: Record<string, unknown> = {}) => jwt.sign(
    { ...claims(createLocalToken(account).token), microsoftToken: "", ...extra },
    process.env.JWT_SECRET!,
);

describe("session cookie", () => {
    it("is httpOnly, secure, sameSite=lax, uncached and expires with its token on every response that sets it", async () => {
        setEnv("BYPASS_SSO", "true");
        const responses = {
            "local login": await request(app).post("/auth/login-local").send({ identifier: account.email, password }),
            "Microsoft login": await request(app).post("/auth/login").send({ microsoft_token: microsoftToken }),
            "dev bypass login": await request(app).post("/auth/login-dev"),
            "role switch": await request(app).post("/auth/session/role").set("Cookie", localCookie()).send({ role: "Lecturer" }),
            "local role switch": await request(app).post("/auth/login-local/role").set("Cookie", localCookie()).send({ role: "Lecturer" }),
            "password change": await request(app).post("/auth/change-password").set("Cookie", localCookie())
                .send({ currentPassword: password, newPassword: "another-long-password" }),
            "pre-5.9 session upgrade": await request(app).get("/auth/session").set("Cookie", `gitbee_token=${pre59Token()}`),
        };
        for (const [label, response] of Object.entries(responses)) {
            assert.equal(response.status, 200, `${label}: ${JSON.stringify(response.body)}`);
            assert.equal(response.headers["cache-control"], "no-store", label);
            const cookie = sessionCookie(response);
            assertHardened(cookie, label);
            const expiresAt = cookie.expires.getTime() / 1000;
            assert.ok(Math.abs(expiresAt - claims(cookie.value).exp!) <= 1, `${label}: cookie and token expire together`);
            assert.ok(expiresAt > Date.now() / 1000, `${label}: expires in the future`);
        }
    });

    it("is cleared with the same attributes on logout and on a rejected session", async () => {
        const responses = {
            logout: await request(app).post("/auth/logout").set("Cookie", localCookie()),
            "rejected session": await request(app).get("/auth/session").set("Cookie", "gitbee_token=not-a-token"),
            "rejected role switch": await request(app).post("/auth/session/role").set("Cookie", "gitbee_token=")
                .send({ role: "Lecturer" }),
        };
        for (const [label, response] of Object.entries(responses)) {
            assert.equal(response.headers["cache-control"], "no-store", label);
            const cookie = sessionCookie(response);
            assert.equal(cookie.value, "", label);
            assert.equal(cookie.expires.getTime(), 0, `${label}: expired`);
            assertHardened(cookie, label);
        }
    });

    it("drops Secure for COOKIE_SECURE=false, but never in production or for a __Host- name", async () => {
        setEnv("COOKIE_SECURE", "false");
        const development = sessionCookie(await request(app).post("/auth/logout"));
        assert.ok(!development.attributes.includes("secure"));
        assert.ok(development.attributes.includes("httponly"), "still httpOnly");
        assert.ok(development.attributes.includes("samesite=lax"), "still sameSite");

        setEnv("NODE_ENV", "production");
        assertHardened(sessionCookie(await request(app).post("/auth/logout")), "production");

        for (const value of [" FALSE ", "False"]) {
            setEnv("NODE_ENV", undefined);
            setEnv("COOKIE_SECURE", value);
            assert.ok(!sessionCookie(await request(app).post("/auth/logout")).attributes.includes("secure"), value);
        }
        setEnv("COOKIE_SECURE", "no");
        assertHardened(sessionCookie(await request(app).post("/auth/logout")), "only \"false\" turns it off");

        // Browsers silently drop these prefixes without Secure, so login would never stick.
        setEnv("COOKIE_SECURE", "false");
        for (const name of ["__Host-gitbee_token", "__Secure-gitbee_token", "__host-gitbee_token"]) {
            setEnv("COOKIE_NAME", name);
            assertHardened(sessionCookie(await request(app).post("/auth/logout"), name), name);
        }
    });

    it("uses COOKIE_NAME for every login, read and logout, and gitbee_token without it", async () => {
        // Microsoft login used to fail with a 500 when COOKIE_NAME was unset.
        for (const name of [undefined, ""]) {
            setEnv("COOKIE_NAME", name);
            const login = await request(app).post("/auth/login").send({ microsoft_token: microsoftToken });
            assert.equal(login.status, 200, JSON.stringify(login.body));
            sessionCookie(login, "gitbee_token");
        }

        setEnv("COOKIE_NAME", "custom_session");
        const login = await request(app).post("/auth/login-local").send({ identifier: account.email, password });
        const token = sessionCookie(login, "custom_session").value;
        assert.equal((await request(app).get("/auth/session").set("Cookie", `custom_session=${token}`)).status, 200);
        assert.equal((await request(app).get("/auth/session").set("Cookie", `gitbee_token=${token}`)).status, 401);
        sessionCookie(await request(app).post("/auth/logout"), "custom_session");
    });

    it("refuses to start with a COOKIE_NAME browsers can't store", () => {
        for (const name of ["gitbee token", "gitbee;token", "gitbee=token", "gitbée", "(gitbee)"]) {
            setEnv("COOKIE_NAME", name);
            assert.throws(checkSessionCookieConfig, /isn't a valid cookie name/, name);
        }
        for (const name of [undefined, "gitbee_token", "__Host-gitbee_token", "gitbee.session-1"]) {
            setEnv("COOKIE_NAME", name);
            assert.doesNotThrow(checkSessionCookieConfig, String(name));
        }
    });

    it("never puts the Microsoft token in the session token or the response", async () => {
        const sso = await request(app).post("/auth/login").send({ microsoft_token: microsoftToken });
        const local = await request(app).post("/auth/login-local").send({ identifier: account.email, password });
        for (const [label, response] of [["Microsoft login", sso], ["local login", local]] as const) {
            const payload = claims(sessionCookie(response).value);
            assert.equal("microsoftToken" in payload, false, label);
            assert.equal(response.body.data.MicrosoftToken, "", label);
        }
        assert.ok(!JSON.stringify(sso.body).includes(microsoftToken));
        assert.ok(!([] as string[]).concat(sso.headers["set-cookie"] ?? []).join(";").includes(microsoftToken));
    });

    it("swaps a pre-5.9 cookie for a hardened one on the next session check, once", async () => {
        const old = pre59Token({ microsoftToken: "eyJ.old.microsoft-token" });
        const before = claims(old);
        const upgraded = await request(app).get("/auth/session").set("Cookie", `gitbee_token=${old}`);
        assert.equal(upgraded.status, 200);
        const cookie = sessionCookie(upgraded);
        assertHardened(cookie, "upgrade");
        const after = claims(cookie.value);
        assert.equal("microsoftToken" in after, false, "claim dropped");
        assert.equal(after.exp, before.exp, "same expiry, not extended");
        for (const claim of ["userId", "nim", "email", "role", "activeRole", "credentialVersion"]) {
            assert.deepEqual(after[claim], before[claim], claim);
        }
        assert.equal(after.authMethod, "local");

        // The upgraded cookie, and any cookie issued since 5.9, is left alone.
        for (const token of [cookie.value, createLocalToken(account).token]) {
            const again = await request(app).get("/auth/session").set("Cookie", `gitbee_token=${token}`);
            assert.equal(again.status, 200);
            assert.equal(again.headers["set-cookie"], undefined);
        }
        // A bearer token is never turned into a cookie.
        const bearer = await request(app).get("/auth/session").set("Authorization", `Bearer ${old}`);
        assert.equal(bearer.status, 200);
        assert.equal(bearer.headers["set-cookie"], undefined);
    });

    it("keeps a 5.8 Microsoft session signed in when it swaps the cookie", async () => {
        const login = await request(app).post("/auth/login").send({ microsoft_token: microsoftToken });
        const before: jwt.JwtPayload = { ...claims(sessionCookie(login).value), microsoftToken: "" };
        const old = jwt.sign(before, process.env.JWT_SECRET!);

        const upgraded = await request(app).get("/auth/session").set("Cookie", `gitbee_token=${old}`);
        assert.equal(upgraded.status, 200);
        const after = claims(sessionCookie(upgraded).value);
        assert.equal("microsoftToken" in after, false);
        for (const claim of ["exp", "userId", "authMethod", "ssoVerificationVersion", "microsoftTenantId", "microsoftSubject"]) {
            assert.deepEqual(after[claim], before[claim], claim);
        }
        const next = await request(app).get("/auth/session").set("Cookie", `gitbee_token=${sessionCookie(upgraded).value}`);
        assert.equal(next.status, 200, "the swapped cookie still signs in");
        assert.equal(next.body.data.authMethod, "sso");
    });

    it("is only ever written through utils/auth/sessionCookie.ts", async () => {
        const root = new URL("../api/", import.meta.url);
        const offenders: string[] = [];
        for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
            if (!entry.isFile() || !entry.name.endsWith(".ts") || /[\\/](generated|node_modules)([\\/]|$)/.test(entry.parentPath)) continue;
            const path = join(entry.parentPath, entry.name).replaceAll("\\", "/");
            if (path.endsWith("utils/auth/sessionCookie.ts")) continue;
            if (/\.(cookie|clearCookie)\(/.test(await readFile(path, "utf8"))) offenders.push(path);
        }
        assert.deepEqual(offenders, []);
    });
});
