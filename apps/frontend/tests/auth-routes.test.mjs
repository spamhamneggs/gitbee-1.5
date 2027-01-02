import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { SignJWT } from "jose";
import { NextRequest } from "next/server.js";
import nextTesting from "next/experimental/testing/server.js";

const { unstable_doesMiddlewareMatch } = nextTesting;

const TEST_JWT_SECRET = "frontend-role-test-secret";
process.env.NEXT_PUBLIC_COOKIE_NAME = "frontend_role_test";
process.env.NEXT_PUBLIC_DEMO = "true";
process.env.JWT_SECRET = TEST_JWT_SECRET;

// Execute the actual proxy without starting Next or requiring an SSO account.
const moduleUrl = (source) => `data:text/javascript;base64,${Buffer.from(
  ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
).toString("base64")}`;
const auth = moduleUrl(await readFile(new URL("../src/lib/auth.ts", import.meta.url), "utf8"));
const source = (await readFile(new URL("../src/proxy.tsx", import.meta.url), "utf8"))
  .replaceAll('"@/lib/auth"', JSON.stringify(auth))
  .replaceAll('"next/server"', JSON.stringify(import.meta.resolve("next/server.js")))
  .replaceAll('"jose"', JSON.stringify(import.meta.resolve("jose")));
const { proxy, config } = await import(moduleUrl(source));
const { SESSION_COOKIE_NAME } = await import(auth);

const pathsByRole = {
  Student: ["/dashboard", "/course", "/profile", "/profile/2702000001"],
  Lecturer: ["/dashboard-lecturer", "/course-lecturer", "/history-lecturer"],
  SCC: ["/dashboard-scc"],
  HoP: ["/dashboard-hop"],
  Admin: ["/dashboard-admin", "/detail-admin-project/1", "/manage-categories", "/manage-student", "/manage-transactions", "/manage-users", "/data-demo"],
};
const memberships = {
  Student: ["Student"], Lecturer: ["Lecturer"],
  SCC: ["SCC", "Lecturer"], HoP: ["HoP", "Lecturer"], Admin: ["Admin", "Lecturer"],
};
const signClaims = (claims, secret = TEST_JWT_SECRET) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .sign(new TextEncoder().encode(secret));
const tokenFor = (role, extra = {}, secret = TEST_JWT_SECRET) => signClaims({
  role: memberships[role], activeRole: role,
  exp: Math.floor(Date.now() / 1000) + 3600, ...extra,
}, secret);
const check = (path, token) => proxy(new NextRequest(`http://localhost:8000${path}`, {
  headers: token ? { cookie: `${SESSION_COOKIE_NAME}=${token}` } : {},
}));

test("Next guards protected and demo pages and leaves other public pages available", async () => {
  for (const path of Object.values(pathsByRole).flat()) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path }), true, path);
  }
  assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: "/demo-login" }), true);
  assert.equal((await check("/demo-login")).headers.get("x-middleware-next"), "1");
  for (const path of ["/", "/explore", "/login/microsoft", "/favicon.ico"]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path }), false, path);
  }
});

test("disabled demo pages are unavailable even to authenticated admins", async () => {
  try {
    delete process.env.NEXT_PUBLIC_DEMO;
    const adminToken = await tokenFor("Admin");
    assert.equal((await check("/data-demo", adminToken)).status, 404);
    assert.equal((await check("/data-demo")).status, 404);
    assert.equal((await check("/demo-login")).status, 404);
    assert.equal((await check("/manage-users", adminToken)).headers.get("x-middleware-next"), "1");
  } finally {
    process.env.NEXT_PUBLIC_DEMO = "true";
  }
});

test("all five local roles can open only routes in their membership", async () => {
  for (const [role, membership] of Object.entries(memberships)) {
    const token = await tokenFor(role);
    for (const [owner, paths] of Object.entries(pathsByRole)) {
      for (const path of paths) {
        const response = await check(path, token);
        assert.equal(response.headers.get("x-middleware-next") === "1", membership.includes(owner), `${role}: ${path}`);
      }
    }
  }
});

test("Student prefixes do not admit staff dashboards or courses", async () => {
  const studentToken = await tokenFor("Student");
  const adminToken = await tokenFor("Admin");
  for (const path of ["/dashboard-admin", "/dashboard-hop", "/dashboard-scc", "/dashboard-lecturer", "/course-lecturer", "/dashboard-admin/nested"]) {
    assert.equal((await check(path, studentToken)).status, 307, path);
  }
  for (const path of ["/dashboardish", "/coursework", "/profile-other", "/manage-users-other"]) {
    assert.equal((await check(path, adminToken)).status, 307, path);
  }
});

test("missing, malformed, expired and malformed-role sessions redirect to login", async () => {
  const badTokens = [
    undefined,
    "broken",
    await tokenFor("Admin", { exp: 1 }),
    await signClaims({ role: ["Admin"] }),
    await tokenFor("Admin", { role: "Admin" }),
    await tokenFor("Admin", { role: [42] }),
  ];
  for (const token of badTokens) {
    const response = await check("/manage-users", token);
    assert.equal(response.status, 307);
    assert.equal(new URL(response.headers.get("location")).pathname, "/login/microsoft");
  }
});

test("forged, unsigned, and tampered tokens are rejected by signature verification", async () => {
  const validAdmin = await tokenFor("Admin");
  const [header, , signature] = validAdmin.split(".");
  const tamperedPayload = Buffer.from(JSON.stringify({
    role: ["Admin", "Lecturer"],
    exp: Math.floor(Date.now() / 1000) + 7200,
  })).toString("base64url");
  const unsignedToken = [
    Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url"),
    tamperedPayload,
    "",
  ].join(".");

  const forgedTokens = [
    await tokenFor("Admin", {}, "wrong-secret"),
    `${header}.${tamperedPayload}.${signature}`,
    unsignedToken,
  ];
  for (const token of forgedTokens) {
    const response = await check("/manage-users", token);
    assert.equal(response.status, 307);
    assert.equal(new URL(response.headers.get("location")).pathname, "/login/microsoft");
  }
});

test("proxy fails closed when JWT_SECRET is missing or uses the default placeholder", async () => {
  const adminToken = await tokenFor("Admin");
  try {
    for (const badSecret of [undefined, "", "   ", "change-me", "CHANGE-ME"]) {
      if (badSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = badSecret;
      const response = await check("/manage-users", adminToken);
      assert.equal(response.status, 307);
      assert.equal(new URL(response.headers.get("location")).pathname, "/login/microsoft");
    }
  } finally {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
  }
});

test("switching the active role keeps both assigned staff dashboards available", async () => {
  for (const role of ["Admin", "SCC", "HoP"]) {
    const token = await tokenFor(role, { activeRole: "Lecturer" });
    assert.equal((await check(pathsByRole[role][0], token)).headers.get("x-middleware-next"), "1");
    assert.equal((await check("/dashboard-lecturer", token)).headers.get("x-middleware-next"), "1");
    assert.equal((await check("/dashboard", token)).status, 307);
  }
});

// Task 5.9 (GB-04, GB-15): the cookie is httpOnly, so browser code gets identity
// from GET /api/auth/session. Only this server-side proxy may read or verify it.
test("only the Next proxy reads or verifies the session cookie", async () => {
  const src = new URL("../src/", import.meta.url);
  const offenders = [];
  for (const entry of await readdir(src, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name).replaceAll("\\", "/");
    const code = await readFile(path, "utf8");
    const allowed = path.endsWith("/src/proxy.tsx") || path.endsWith("/src/lib/auth.ts");
    if (/js-cookie|document\.cookie/.test(code)) offenders.push(`${path}: reads cookies in the browser`);
    if (!allowed && /jsonwebtoken|jwt-decode|decodeJwt|jwtVerify|from ["']jose["']|SESSION_COOKIE_NAME|cookies\(\)/.test(code)) {
      offenders.push(`${path}: reads or decodes the session cookie`);
    }
  }
  assert.deepEqual(offenders, []);
});
