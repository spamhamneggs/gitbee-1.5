// A page on another subdomain of the same site gets the SameSite=Lax cookie
// sent with the HTML forms it posts. The auth and upload routes check the
// Origin; every other POST route is safe from those forms only because the API
// parses JSON bodies and no form bodies (a form can send only urlencoded,
// multipart or text/plain), so a form reaches the handler with no body.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, describe, it } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "same-site-forms-test-secret";
process.env.COOKIE_NAME = "same_site_forms_test";
process.env.WEB_URL = "https://gitbee.example";
process.env.DEMO_TOOLS = "true"; // mounts the data-tools router, so its routes are probed too
const { createToken, getLocalRoles } = await import("../api/utils/auth/auth.js");
const { default: routes, resourceRoutes } = await import("../api/routes/Routes.js");
const { prisma } = await import("../api/prisma/client.js");

// Express 5 doesn't keep a nested router's mount path, so it's listed here.
const nestedMounts: Record<string, string> = { "/user": "/admin/data-tools" };

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle: { stack?: Layer[] } };
const postRoutes: string[] = [];
const walk = (prefix: string, stack: Layer[], nested = false) => {
    for (const layer of stack) {
        if (layer.route?.methods.post) postRoutes.push(`${prefix}${layer.route.path}`);
        if (layer.route || !layer.handle.stack) continue;
        const mount = nestedMounts[prefix];
        assert.ok(mount && !nested, `a router nested under ${prefix}: add its mount path to nestedMounts`);
        walk(`${prefix}${mount}`, layer.handle.stack, true);
    }
};
for (const [prefix, router] of Object.entries(resourceRoutes)) walk(prefix, router.stack as Layer[]);

// Every Prisma call is recorded and answered without a database. The session
// lookup gets the signed-in user; a write means a form reached a handler.
const calls: string[] = [];
const isWrite = (call: string) => /\.(create|update|upsert|delete)|^\$execute/.test(call);
const staff = (role: string) => ({
    id: 101, email: "victim@example.com", name: "Victim", role, user_type: "staff", student_id: null,
    lecturer_code: "VICTIM", credential_version: 0,
    microsoft_tenant_id: "11111111-2222-4333-8444-555555555555", microsoft_subject: "same-site-forms-subject",
});
const users = {
    Admin: staff("Admin"), Lecturer: staff("Lecturer"), SCC: staff("SCC"), HoP: staff("HoP"),
    Student: { ...staff("Student"), user_type: "student", student_id: "2501959296", lecturer_code: null },
};
let sessionUser: (typeof users)[keyof typeof users] = users.Admin;
const cookieFor = (user: typeof sessionUser) => {
    const nim = user.student_id ?? user.lecturer_code!;
    return `same_site_forms_test=${createToken(nim, nim, user.name, user.email, getLocalRoles(user), "",
        undefined, user.id, 0, user.microsoft_tenant_id, user.microsoft_subject).token}`;
};

const client = prisma as unknown as Record<string, unknown>;
const originals: [Record<string, unknown>, string, unknown][] = [];
const stub = (target: Record<string, unknown>, key: string, fn: (...args: unknown[]) => unknown) => {
    originals.push([target, key, target[key]]);
    target[key] = fn;
};
const delegates = [...Object.keys(client), ...Object.getOwnPropertyNames(Object.getPrototypeOf(client))]
    .filter((key) => !/^[$_]/.test(key) && typeof (client[key] as { findMany?: unknown } | null)?.findMany === "function");
for (const model of delegates) {
    for (const method of ["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count",
        "aggregate", "groupBy", "create", "createMany", "createManyAndReturn", "update", "updateMany",
        "updateManyAndReturn", "upsert", "delete", "deleteMany"]) {
        stub(client[model] as Record<string, unknown>, method, async () => {
            calls.push(`${model}.${method}`);
            if (model === "user" && method === "findUnique") return { ...sessionUser };
            return /^findMany$|^groupBy$|AndReturn$/.test(method) ? [] : method === "count" ? 0 : null;
        });
    }
}
for (const raw of ["$queryRaw", "$queryRawUnsafe", "$executeRaw", "$executeRawUnsafe"]) {
    stub(client, raw, async () => { calls.push(raw); return raw.startsWith("$execute") ? 0 : []; });
}
stub(client, "$transaction", async (arg: unknown) => typeof arg === "function" ? arg(prisma) : Promise.all(arg as unknown[]));
after(() => { for (const [target, key, value] of originals.reverse()) target[key] = value; });

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api", routes);

// Fields that would pass validation on several routes if a form body were
// parsed (major_ids[0] is how a urlencoded form sends an array).
const fields: Record<string, string> = {
    lecturer_code: "EVIL1", email: "evil@example.com", name: "Evil", role: "Admin", password: "attacker-password",
    "major_ids[0]": "1", user_id: "1", project_id: "1", class_transaction_id: "1", student_ids: "2501959297",
    category_name: "x", technology_name: "x", status: "Accepted",
};
const formSubmissions: Record<string, (call: request.Test) => request.Test> = {
    urlencoded: (call) => call.type("form").send(new URLSearchParams(fields).toString()),
    multipart: (call) => Object.entries(fields).reduce((form, [key, value]) => form.field(key, value), call),
    "text/plain": (call) => call.set("Content-Type", "text/plain").send(JSON.stringify(fields)),
    "empty form": (call) => call.type("form").send(""),
    // fetch(url, { method: "POST", mode: "no-cors", credentials: "include" })
    "no body": (call) => call,
};

describe("same-site form posts", () => {
    it("finds every POST route, nested routers included", () => {
        assert.ok(postRoutes.includes("/user/admin/set-password"));
        assert.ok(postRoutes.includes("/user/admin/data-tools/imports/save"));
        assert.ok(postRoutes.length >= 20, `only ${postRoutes.length} POST routes found`);
        assert.ok(delegates.includes("user") && delegates.length > 5, `Prisma models not stubbed: ${delegates}`);
    });

    it("change nothing on any POST route, whatever the victim's role", async () => {
        for (const path of postRoutes) {
            for (const user of Object.values(users)) {
                for (const [kind, submit] of Object.entries(formSubmissions)) {
                    sessionUser = user;
                    calls.length = 0;
                    const response = await submit(request(app).post(`/api${path}`)
                        .set("Origin", "https://other.gitbee.example").set("Cookie", cookieFor(user)));
                    const where = `${kind} to ${path} as ${user.role}: ${response.status} ${JSON.stringify(response.body)}`;
                    // A refusal, not a crash: a 500 could hide a write the stubs above don't see.
                    assert.ok(response.status >= 400 && response.status < 500, where);
                    assert.deepEqual(calls.filter(isWrite), [], where);
                    assert.equal(response.headers["set-cookie"], undefined, where);
                }
            }
        }
    });

    it("lets the same sessions through as JSON from WEB_URL, so the refusals above aren't auth failures", async () => {
        for (const path of postRoutes.filter((route) => !route.startsWith("/auth/"))) {
            const statuses = [];
            let reached = false;
            for (const user of Object.values(users)) {
                sessionUser = user;
                const response = await request(app).post(`/api${path}`)
                    .set("Origin", "https://gitbee.example").set("Cookie", cookieFor(user)).send(fields);
                statuses.push(response.status);
                // The API's own JSON answer, past auth: not Express's 404 for a path that isn't routed.
                reached ||= typeof response.body.status === "boolean" && ![401, 403].includes(response.status);
            }
            assert.ok(reached, `${path}: no role got past auth (${statuses})`);
        }
    });

    it("parses no form bodies anywhere in api/", async () => {
        const apiDir = new URL("../api/", import.meta.url);
        const files = (await readdir(apiDir, { recursive: true }))
            .filter((file) => /\.ts$/.test(file) && !/prisma[\\/]generated/.test(file));
        assert.ok(files.length > 20, `only ${files.length} files under api/`);
        for (const file of files) {
            // Comments may mention the parsers they explain the absence of.
            const code = (await readFile(new URL(file.replaceAll("\\", "/"), apiDir), "utf8"))
                .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
            const parser = /\burlencoded\s*\(|express\.(text|raw)\s*\(|["']body-parser["']/.exec(code);
            assert.equal(parser, null, `api/${file} parses a form body: ${parser?.[0]}`);
        }
        const index = await readFile(new URL("index.ts", apiDir), "utf8");
        assert.match(index, /^app\.use\(express\.json\(/m);
    });
});
