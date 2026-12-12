// Login CSRF: a page on another site must not be able to submit a form to the
// auth routes and leave the victim's browser signed in to the attacker's
// account (or signed out). The browser keeps a cookie set by a top-level form
// POST even with SameSite=Lax, so these routes refuse form bodies and other
// origins themselves.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import { generateKeyPair, SignJWT } from "jose";
import request from "supertest";

process.env.JWT_SECRET = "login-csrf-test-secret";
process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
delete process.env.COOKIE_NAME;
const { prisma } = await import("../api/prisma/client.js");
const { createAuthRoutes } = await import("../api/routes/auth/authRoutes.js");
const { createLocalToken, verifyMicrosoftIdToken } = await import("../api/utils/auth/auth.js");
const { hashPassword } = await import("../api/utils/auth/password.js");

const webUrl = "https://gitbee.example";
const microsoftTenantId = "11111111-2222-4333-8444-555555555555";
const microsoftClientId = "login-csrf-client-id";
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
    microsoft_tenant_id: microsoftTenantId, microsoft_subject: "login-csrf-subject",
};
// Any valid Microsoft ID token works here, the attacker's own included.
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

// The form parser api/index.ts used to install stays in front of the routes
// here, to show the routes refuse form bodies whatever parsers the app has.
const app = express();
app.use(express.json(), express.urlencoded({ extended: true }), cookieParser());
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
    setEnv("WEB_URL", webUrl);
    setEnv("BYPASS_SSO", "true");
    setEnv("NODE_ENV", undefined);
    setEnv("ENABLE_LOCAL_LOGIN", undefined);
});
afterEach(() => {
    for (const restore of restores.splice(0).reverse()) restore();
});
after(async () => prisma.$disconnect());

interface AuthRoute {
    path: string;
    /** What the frontend sends; the dev login and logout send no body. */
    body?: Record<string, string>;
    /** Needs a signed-in session. Sent on attacks too, as a same-site page would. */
    signedIn?: boolean;
}
const routes: AuthRoute[] = [
    { path: "/login", body: { microsoft_token: microsoftToken } },
    { path: "/login-local", body: { identifier: account.email, password } },
    { path: "/login-dev" },
    { path: "/session/role", body: { role: "Lecturer" }, signedIn: true },
    { path: "/login-local/role", body: { role: "Lecturer" }, signedIn: true },
    { path: "/change-password", body: { currentPassword: password, newPassword: "another-long-password" }, signedIn: true },
    { path: "/logout", signedIn: true },
];

const localCookie = () => `gitbee_token=${createLocalToken(account).token}`;
function post(route: AuthRoute, origin?: string) {
    let call = request(app).post(`/auth${route.path}`);
    if (origin !== undefined) call = call.set("Origin", origin);
    if (route.signedIn) call = call.set("Cookie", localCookie());
    return call;
}

// The three bodies an HTML form can send, each with the fields the route reads.
// A text/plain form can smuggle a JSON-looking body through one field's name.
type Call = ReturnType<typeof post>;
const formSubmissions: Record<string, (call: Call, body: Record<string, string>) => Call> = {
    urlencoded: (call, body) => call.type("form").send(body),
    "text/plain": (call, body) => call.set("Content-Type", "text/plain").send(JSON.stringify(body)),
    multipart: (call, body) => Object.entries({ submit: "", ...body })
        .reduce((form, [name, value]) => form.field(name, value), call),
};

function assertRefused(response: request.Response, status: number, label: string) {
    assert.equal(response.status, status, `${label}: ${response.status} ${JSON.stringify(response.body)}`);
    assert.equal(response.headers["set-cookie"], undefined, `${label} set a cookie`);
}
function assertAccepted(response: request.Response, label: string) {
    assert.equal(response.status, 200, `${label}: ${response.status} ${JSON.stringify(response.body)}`);
    const cookies = ([] as string[]).concat(response.headers["set-cookie"] ?? []);
    assert.ok(cookies.some((cookie) => cookie.startsWith("gitbee_token=")), `${label} set no session cookie`);
}

describe("login CSRF", () => {
    it("covers every POST route the auth router serves", () => {
        const posts = (authRoutes.stack as { route?: { path: string; methods: Record<string, boolean> } }[])
            .flatMap((layer) => layer.route?.methods.post ? [layer.route.path] : []);
        assert.deepEqual(posts.sort(), routes.map((route) => route.path).sort());
    });

    it("refuses a form another site submits, without setting or clearing a cookie", async () => {
        // Another site, a same-site page on another subdomain, and an opaque
        // origin (a sandboxed frame, or a form POST redirected across origins).
        for (const origin of ["https://attacker.example", "https://other.gitbee.example", "null"]) {
            for (const route of routes) {
                for (const [type, submit] of Object.entries(formSubmissions)) {
                    const label = `${type} POST ${route.path} from ${origin}`;
                    assertRefused(await submit(post(route, origin), route.body ?? {}), 403, label);
                }
            }
        }
    });

    it("refuses form and untyped bodies without an Origin header, and even from WEB_URL", async () => {
        for (const route of routes) {
            for (const [type, submit] of Object.entries(formSubmissions)) {
                assertRefused(await submit(post(route), route.body ?? {}), 415, `${type} POST ${route.path} without Origin`);
                assertRefused(await submit(post(route, webUrl), route.body ?? {}), 415, `${type} POST ${route.path} from WEB_URL`);
            }
            // An empty form has no body, but still sends its Content-Type.
            assertRefused(await post(route).type("form").send({}), 415, `empty form POST ${route.path}`);
            // A body with no Content-Type at all (fetch with a Blob) isn't JSON either.
            const untyped = await post(route).send(Buffer.from(JSON.stringify(route.body ?? {})));
            assertRefused(untyped, 415, `untyped POST ${route.path}`);
        }
    });

    it("refuses JSON from any origin but WEB_URL", async () => {
        for (const route of routes) {
            assertRefused(await post(route, "https://attacker.example").send(route.body ?? {}), 403, `JSON POST ${route.path} from another site`);
        }
    });

    it("accepts the frontend's requests: JSON from WEB_URL, and the bodyless dev login and logout", async () => {
        for (const route of routes) {
            const label = `POST ${route.path} from WEB_URL`;
            // The frontend's fetch for the dev login and logout sends no body
            // and no Content-Type, only Content-Length: 0.
            const response = route.body
                ? await post(route, webUrl).send(route.body)
                : await post(route, webUrl).set("Content-Length", "0");
            assertAccepted(response, label);
            const charset = await post(route, webUrl).set("Content-Type", "application/json; charset=utf-8")
                .send(JSON.stringify(route.body ?? {}));
            assertAccepted(charset, `${label} with a charset`);
        }
    });

    it("accepts JSON without an Origin header, as non-browser clients send it", async () => {
        for (const route of routes) {
            assertAccepted(await post(route).send(route.body ?? {}), `JSON POST ${route.path} without Origin`);
        }
    });

    it("trusts WEB_URL as an origin, and no origin at all while it's unset or isn't one", async () => {
        const login = routes.find((route) => route.path === "/login-local")!;
        setEnv("WEB_URL", `${webUrl}/`);
        assertAccepted(await post(login, webUrl).send(login.body!), "WEB_URL with a trailing slash");
        setEnv("WEB_URL", undefined);
        assertRefused(await post(login, "http://localhost:8000").send(login.body!), 403, "WEB_URL unset");
        assertAccepted(await post(login).send(login.body!), "WEB_URL unset, no Origin");
        // A scheme-less value parses as a URL whose origin is "null".
        setEnv("WEB_URL", "localhost:8000");
        assertRefused(await post(login, "null").send(login.body!), 403, "WEB_URL without a scheme");
    });
});
