// The admin upload routes take a multipart body, which an HTML form can send.
// A page on another subdomain of the same site gets the admin's SameSite=Lax
// cookie sent with its form posts, so these routes refuse other origins before
// reading the file.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET = "upload-origin-test-secret";
process.env.COOKIE_NAME = "upload_origin_test";
process.env.WEB_URL = "https://gitbee.example";
process.env.DEMO_TOOLS = "true"; // mounts the nested data-tools router, so the route scan walks it
const { createToken } = await import("../api/utils/auth/auth.js");
const { default: userRoutes } = await import("../api/routes/user/userRoutes.js");
const { resourceRoutes } = await import("../api/routes/Routes.js");
const { uploadCsv } = await import("../api/middlewares/uploadMiddleware.js");
const { trustedOriginMiddleware } = await import("../api/middlewares/trustedOriginMiddleware.js");
const { prismaUserStore } = await import("../api/utils/csv/csvUserImport.js");
const { prisma } = await import("../api/prisma/client.js");
const { createFakeUserStore } = await import("./fakeUserStore.js");

const admin = {
    id: 101, email: "admin@example.com", role: "Admin", user_type: "staff",
    student_id: null, lecturer_code: "admin-user", credential_version: 0,
    microsoft_tenant_id: "11111111-2222-4333-8444-555555555555",
    microsoft_subject: "upload-origin-subject",
};
const adminCookie = `upload_origin_test=${createToken(
    admin.lecturer_code, admin.lecturer_code, "Admin User", admin.email, ["Admin", "Lecturer"], "", "Admin",
    admin.id, 0, admin.microsoft_tenant_id, admin.microsoft_subject,
).token}`;

const userDelegate = prisma.user as Record<"findUnique", unknown>;
let originalFindUnique: unknown;
let fakeStore = createFakeUserStore();
beforeEach(() => {
    fakeStore = createFakeUserStore();
    originalFindUnique = userDelegate.findUnique;
    userDelegate.findUnique = (async () => ({ ...admin })) as typeof originalFindUnique;
    mock.method(prismaUserStore, "findExistingUsers", fakeStore.findExistingUsers);
    mock.method(prismaUserStore, "collationKeys", fakeStore.collationKeys);
    mock.method(prismaUserStore, "createMany", fakeStore.createMany);
    mock.method(prismaUserStore, "findCreatedByBatch", fakeStore.findCreatedByBatch!);
});
afterEach(() => {
    mock.restoreAll();
    userDelegate.findUnique = originalFindUnique;
});
after(async () => prisma.$disconnect());

const app = express();
app.use(cookieParser());
app.use("/api/user", userRoutes);

const studentCsv = "nim,name,email,binusian_id,major_code,password\n2501959296,Ada,ada@example.com,B123,COMP,secret\n";
const uploads = [
    { path: "/admin/upload-student-csv", file: studentCsv, filename: "students.csv", type: "text/csv" },
    { path: "/admin/upload-staff-csv", file: studentCsv, filename: "staff.csv", type: "text/csv" },
    { path: "/admin/upload-transaction-csv", file: studentCsv, filename: "classes.csv", type: "text/csv" },
    { path: "/admin/upload-student-roster-csv", file: studentCsv, filename: "roster.csv", type: "text/csv" },
];
const upload = (route: typeof uploads[number], origin?: string) => {
    const call = request(app).post(`/api/user${route.path}`).set("Cookie", adminCookie);
    if (origin !== undefined) call.set("Origin", origin);
    return call.attach("file", Buffer.from(route.file), { filename: route.filename, contentType: route.type });
};

describe("admin upload origin", () => {
    it("refuses an upload from any origin but WEB_URL before reading the file, even with the admin's cookie", async () => {
        // A same-site page on another subdomain, another site, and an opaque origin.
        for (const origin of ["https://other.gitbee.example", "https://attacker.example", "null"]) {
            for (const route of uploads) {
                const response = await upload(route, origin);
                assert.equal(response.status, 403, `${route.path} from ${origin}: ${JSON.stringify(response.body)}`);
                assert.equal(response.body.errors, "Cross-origin request refused", `${route.path} from ${origin}`);
            }
        }
        assert.equal(fakeStore.users.length, 0, "a refused upload imported users");
    });

    it("still imports what the frontend uploads from WEB_URL, and uploads with no Origin", async () => {
        for (const origin of ["https://gitbee.example", undefined]) {
            fakeStore = createFakeUserStore();
            mock.method(prismaUserStore, "findExistingUsers", fakeStore.findExistingUsers);
            mock.method(prismaUserStore, "createMany", fakeStore.createMany);
            mock.method(prismaUserStore, "findCreatedByBatch", fakeStore.findCreatedByBatch!);
            const response = await upload(uploads[0]!, origin);
            assert.equal(response.status, 200, `${origin ?? "no Origin"}: ${JSON.stringify(response.body)}`);
            assert.equal(fakeStore.users[0]?.student_id, "2501959296");
        }
        // The class transaction & roster CSV routes reach their parser, which rejects wrong headers with 400 (not 403).
        for (const route of uploads.slice(2)) {
            const response = await upload(route, "https://gitbee.example");
            assert.notEqual(response.status, 403, `${route.path}: ${JSON.stringify(response.body)}`);
        }
    });

    it("checks the origin before every upload parser in the API", () => {
        type Layer = { route?: { path: string; stack: Layer[] }; slash: boolean; handle: { name: string; stack?: Layer[] } };
        const guarded: string[] = [];
        let nestedRouters = 0;
        // Walks routes, router-level middleware and nested routers in order; a
        // check earlier on the way down covers what follows when it's on the
        // route itself or mounted for every path (use(check), which Express
        // marks `slash`). Express 5 doesn't keep a nested router's mount path,
        // so its routes show under "/…".
        const walk = (path: string, stack: Layer[], checked: boolean, inRoute = false) => {
            for (const layer of stack) {
                if (layer.handle === trustedOriginMiddleware && (inRoute || layer.slash)) checked = true;
                // Every upload route must use uploadCsv; raw multerMiddleware is retired.
                assert.notEqual(layer.handle.name, "multerMiddleware", `${path} still uses raw multerMiddleware`);
                if (layer.handle === uploadCsv) {
                    assert.ok(checked, `${path} parses an upload without checking the origin first`);
                    guarded.push(path);
                }
                if (layer.route) walk(`${path}${layer.route.path}`, layer.route.stack, checked, true);
                else if (layer.handle.stack) {
                    nestedRouters++;
                    walk(`${path}/…`, layer.handle.stack, checked);
                }
            }
        };
        for (const [prefix, router] of Object.entries(resourceRoutes)) walk(prefix, router.stack as Layer[], false);
        assert.ok(nestedRouters > 0, "the data-tools router wasn't walked");
        // Fails if the parsers above stop being recognized, rather than passing with nothing checked.
        assert.deepEqual(guarded.sort(), uploads.map((route) => `/user${route.path}`).sort());
    });
});
