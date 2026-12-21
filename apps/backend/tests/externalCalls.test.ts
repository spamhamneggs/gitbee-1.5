// Bluejack (semesters) through the shared client, against a local stand-in
// server: lookups are cached (AR-14) and kept while a refresh runs or fails,
// failures and unusable answers aren't cached, a passing failure is retried
// within the call, and CSV roster upload endpoints pick up new semesters per
// row and report outages consistently.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it, type TestContext } from "node:test";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET ??= "external-calls-test-secret";

const LIST = "/bluejack/Semester/GetSemestersWithActiveDate";
const ACTIVE = "/bluejack/Semester/Active";
const initialSemesters = [
    { SemesterID: "SEM-2520", Description: "Even Semester 2025/2026" },
    { SemesterID: "SEM-2610", Description: "Odd Semester 2026/2027" },
];
const addedSemester = { SemesterID: "SEM-2620", Description: "Even Semester 2026/2027" };
// Bluejack spells the id SemesterId for the active semester, SemesterID in the list.
const activeSemester = { SemesterId: "SEM-2610", Description: "Odd Semester 2026/2027" };
let semesters = initialSemesters;
// When set, every Bluejack path answers with exactly this.
let rawAnswer: { status: number; body: string; type?: string } | null = null;
let hits: Record<string, number> = {};
let failNext = 0;
let delayMs = 0;

const upstream = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    hits[url.pathname] = (hits[url.pathname] ?? 0) + 1;
    const reply = (status: number, body: unknown) => setTimeout(() => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
    }, delayMs);
    if (failNext > 0) {
        failNext -= 1;
        return reply(503, { message: "Bluejack is down" });
    }
    if (rawAnswer && url.pathname.startsWith("/bluejack/")) {
        res.writeHead(rawAnswer.status, { "Content-Type": rawAnswer.type ?? "application/json" });
        return res.end(rawAnswer.body);
    }
    if (url.pathname === LIST) return reply(200, semesters);
    if (url.pathname === ACTIVE) return reply(200, activeSemester);
    return reply(404, { message: "not found" });
});

await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
const { port } = upstream.address() as AddressInfo;
process.env.BLUEJACK_API = `http://127.0.0.1:${port}/bluejack/`;

const { default: SemesterService, SEMESTER_CACHE_TTL_MS } = await import("../api/services/semester/semesterService.js");
const { default: AuthService } = await import("../api/services/auth/authService.js");
const { default: semesterRoutes } = await import("../api/routes/semester/semesterRoutes.js");
const { default: userRoutes } = await import("../api/routes/user/userRoutes.js");
const { default: ClassRosterService } = await import("../api/services/class/classRosterService.js");
const { prismaUserStore } = await import("../api/utils/csv/csvUserImport.js");
const { createFakeUserStore } = await import("./fakeUserStore.js");
const { prisma } = await import("../api/prisma/client.js");
const { createToken } = await import("../api/utils/auth/auth.js");

const sessionAdmin = {
    id: 9001,
    email: "external-calls-admin@example.test",
    role: "Admin",
    user_type: "staff",
    student_id: null,
    lecturer_code: "D5001",
    credential_version: 0,
    microsoft_tenant_id: "11111111-2222-4333-8444-555555555555",
    microsoft_subject: "test-microsoft-subject",
};
const originalFindUnique = prisma.user.findUnique;
const sessionToken = createToken(
    "D5001", "BN9001", "External Calls Admin", sessionAdmin.email,
    ["Admin", "Lecturer"], "", "Admin", sessionAdmin.id, 0,
    "11111111-2222-4333-8444-555555555555", "test-microsoft-subject",
).token;

const app = express();
// These integration checks focus on upstream behavior; give every API request
// a real signed session and resolve it to this isolated admin fixture.
app.use((req, _res, next) => {
    req.headers.authorization = `Bearer ${sessionToken}`;
    next();
});
app.use("/api/semester", semesterRoutes);
app.use("/api/user", userRoutes);

const csvBuffer = (rows: (string | number)[][]) =>
    Buffer.from(rows.map((row) => row.join(",")).join("\n") + "\n");
const classCsv = (term: number | string) => csvBuffer([
    ["term_code", "lecturer_code", "lecturer_name", "course_code", "course_name", "class", "location"],
    [term, "D5001", "Eka", "COMP6100001", "Software Engineering", "LA01", "Kemanggisan"],
]);
const studentCsv = (term: number | string) => csvBuffer([
    ["student_id", "student_name", "term_code", "course_code", "class"],
    ["2702000001", "Student One", term, "COMP6100001", "LA01"],
]);

type InsertedRows = { semester_id: string }[];
type InsertModel = "classTransaction" | "studentListTransaction";
/** Replaces both roster inserts and lookups with ones that record their rows. */
function captureInserts(t: TestContext) {
    const inserted: Record<InsertModel, InsertedRows[]> = { classTransaction: [], studentListTransaction: [] };
    const originalCollationKeys = prismaUserStore.collationKeys;
    prismaUserStore.collationKeys = createFakeUserStore().collationKeys;
    t.after(() => { prismaUserStore.collationKeys = originalCollationKeys; });
    for (const model of ["classTransaction", "studentListTransaction"] as const) {
        const delegate = prisma[model] as unknown as {
            createMany: (args: { data: InsertedRows }) => Promise<{ count: number }>;
            findMany: () => Promise<unknown[]>;
        };
        const originalCreateMany = delegate.createMany;
        const originalFindMany = delegate.findMany;
        delegate.createMany = async (args) => {
            inserted[model].push(args.data);
            return { count: args.data.length };
        };
        delegate.findMany = async () => [];
        t.after(() => {
            delegate.createMany = originalCreateMany;
            delegate.findMany = originalFindMany;
        });
    }
    return inserted;
}

before(() => {
    SemesterService.clearCache();
    prisma.user.findUnique = (async () => sessionAdmin) as typeof originalFindUnique;
});
beforeEach(() => {
    SemesterService.clearCache();
    hits = {};
    failNext = 0;
    delayMs = 0;
    rawAnswer = null;
    semesters = initialSemesters;
});
after(async () => {
    upstream.closeAllConnections();
    upstream.close();
    prisma.user.findUnique = originalFindUnique;
    await prisma.$disconnect();
});

describe("semester lookups", () => {
    it("ask Bluejack once and serve repeat requests from the cache", async () => {
        for (let i = 0; i < 3; i += 1) {
            const all = await request(app).get("/api/semester/all");
            const current = await request(app).get("/api/semester/current");
            assert.equal(all.status, 200);
            assert.deepEqual(all.body.data, semesters);
            assert.deepEqual(current.body.data, activeSemester);
        }
        // The CSV roster imports read the semester list through the same cache.
        assert.deepEqual((await SemesterService.getAllSemesterData()).data, semesters);

        assert.deepEqual(hits, { [LIST]: 1, [ACTIVE]: 1 });
    });

    it("share one Bluejack call between concurrent requests", async () => {
        delayMs = 50;
        const responses = await Promise.all(
            Array.from({ length: 5 }, () => request(app).get("/api/semester/current"))
        );

        assert.ok(responses.every((response) => response.status === 200));
        assert.equal(hits[ACTIVE], 1);
    });

    it("recover from one passing failure within the same request (AR-14)", async () => {
        failNext = 1;
        const response = await request(app).get("/api/semester/all");

        assert.equal(response.status, 200);
        assert.deepEqual(response.body.data, semesters);
        assert.equal(hits[LIST], 2, "the 503, then the retry");
    });

    it("don't cache a failure, so the next request asks again", async () => {
        failNext = 2;
        const failed = await request(app).get("/api/semester/all");
        const retried = await request(app).get("/api/semester/all");

        assert.equal(failed.status, 400);
        assert.deepEqual(failed.body.errors, { message: "Bluejack is down" });
        assert.equal(retried.status, 200);
        assert.equal(hits[LIST], 3);
    });

    it("ask Bluejack again once the cached answer is an hour old", async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
        await SemesterService.getCurrentSemesterData();
        t.mock.timers.tick(SEMESTER_CACHE_TTL_MS - 1);
        await SemesterService.getCurrentSemesterData();
        assert.equal(hits[ACTIVE], 1);

        t.mock.timers.tick(2);
        await SemesterService.getCurrentSemesterData();
        assert.equal(hits[ACTIVE], 2);
    });

    it("keep using an hour-old answer while Bluejack can't be reached", async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
        await request(app).get("/api/semester/all");
        await request(app).get("/api/semester/current");
        t.mock.timers.tick(SEMESTER_CACHE_TTL_MS + 1);

        failNext = 4; // both lookups and their retries get a 503
        const all = await request(app).get("/api/semester/all");
        const current = await request(app).get("/api/semester/current");
        assert.equal(all.status, 200);
        assert.deepEqual(all.body.data, initialSemesters);
        assert.equal(current.status, 200);
        assert.deepEqual(current.body.data, activeSemester);

        // Once Bluejack answers properly again, its answer replaces the old one.
        semesters = [...initialSemesters, addedSemester];
        assert.deepEqual((await request(app).get("/api/semester/all")).body.data, semesters);
        assert.deepEqual((await request(app).get("/api/semester/all")).body.data, semesters);
        assert.equal(hits[LIST], 4, "fill, 503 and retry, the recovery; then cached");
    });

    it("reject unusable Bluejack answers after the hour without bringing the old answer back later", async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
        for (const [path, answer] of [
            ["/api/semester/current", '{"message":"no active semester"}'],
            ["/api/semester/all", "[]"],
        ] as const) {
            SemesterService.clearCache();
            rawAnswer = null;
            assert.equal((await request(app).get(path)).status, 200, `${path} is cached`);
            t.mock.timers.tick(SEMESTER_CACHE_TTL_MS + 1);

            // Between semesters, say: Bluejack answered, so the old answer doesn't replace it.
            rawAnswer = { status: 200, body: answer };
            const answered = await request(app).get(path);
            assert.equal(answered.status, 400, path);
            assert.equal(answered.body.status, false, path);
            assert.equal(answered.body.data, null, path);

            // Bluejack has moved on from the old answer, so an outage doesn't bring it back.
            rawAnswer = null;
            failNext = 2;
            const down = await request(app).get(path);
            assert.equal(down.status, 400, path);
            assert.deepEqual(down.body.errors, { message: "Bluejack is down" }, path);
        }
    });

    it("reject odd answers without caching them", async () => {
        for (const answer of [
            { status: 200, body: "<html>Please sign in to the proxy</html>", type: "text/html" },
            { status: 200, body: "[]" },
            { status: 200, body: '{"error":"maintenance"}' },
            { status: 200, body: '"Semester service paused"' },
            { status: 200, body: '[{"SemesterID": "SEM-2610"' },
            { status: 200, body: '[{"Description":"Odd Semester 2026/2027"}]' },
            { status: 200, body: '[{"SemesterID":null,"Description":"Odd Semester 2026/2027"}]' },
            { status: 200, body: '[{"SemesterID":"  ","Description":"Odd Semester 2026/2027"}]' },
            { status: 200, body: '[{"SemesterID":"SEM-2610"}]' },
            { status: 200, body: '[{"SemesterID":"SEM-2610","Description":"Odd Semester 2026/2027"},{"SemesterID":"SEM-2620"}]' },
        ]) {
            SemesterService.clearCache();
            hits = {};
            rawAnswer = answer;
            const first = await request(app).get("/api/semester/all");
            await request(app).get("/api/semester/all");

            assert.equal(first.status, 400, answer.body);
            assert.equal(first.body.status, false, answer.body);
            assert.equal(hits[LIST], 2, `not cached: ${answer.body}`);
        }
    });

    it("cache the active semester only with the SemesterId and Description callers read", async () => {
        for (const [body, cached] of [
            ['{"SemesterId":"SEM-2610","Description":"Odd Semester 2026/2027"}', true],
            ['{"SemesterID":"SEM-2610","Description":"Odd Semester 2026/2027"}', false],
            ['{"SemesterId":null,"Description":"Odd Semester 2026/2027"}', false],
            ['{"SemesterId":"   ","Description":"Odd Semester 2026/2027"}', false],
            ['{"SemesterId":"SEM-2610"}', false],
            ['{"message":"no active semester"}', false],
            ["[]", false],
            ["null", false],
        ] as const) {
            SemesterService.clearCache();
            hits = {};
            rawAnswer = { status: 200, body };
            const first = await request(app).get("/api/semester/current");
            await request(app).get("/api/semester/current");

            assert.equal(first.status, cached ? 200 : 400, body);
            assert.equal(first.body.status, cached, body);
            assert.equal(hits[ACTIVE], cached ? 1 : 2, body);
        }
    });

    it("don't keep an answer with a blank id once Bluejack recovers", async () => {
        rawAnswer = { status: 200, body: '{"SemesterId":null,"Description":"Odd Semester 2026/2027"}' };
        await request(app).get("/api/semester/current");
        rawAnswer = null;
        const recovered = await request(app).get("/api/semester/current");
        await request(app).get("/api/semester/current");

        assert.deepEqual(recovered.body.data, activeSemester);
        assert.equal(hits[ACTIVE], 2, "the usable answer is the one cached");
    });

    it("skip and refresh the cache for a fresh lookup", async () => {
        assert.equal((await SemesterService.getAllSemesterData()).fromCache, false);
        semesters = [...initialSemesters, addedSemester];

        const cached = await SemesterService.getAllSemesterData();
        assert.equal(cached.fromCache, true);
        assert.equal((cached.data as unknown[]).length, 2, "still cached");
        const fresh = await SemesterService.getAllSemesterData({ fresh: true });
        assert.equal(fresh.fromCache, false);
        assert.equal((fresh.data as unknown[]).length, 3);
        assert.equal(((await SemesterService.getAllSemesterData()).data as unknown[]).length, 3, "cache refreshed");
        assert.equal(hits[LIST], 2);
    });

    it("keep serving the cached list while a refresh runs, and after it fails", async () => {
        await request(app).get("/api/semester/all"); // caches the list
        failNext = 2; // the refresh and its retry both get a 503
        delayMs = 100;
        const failedImport = ClassRosterService.importClassTransactionsFromCsv(classCsv(2620))
            .then(() => null, (error: Error) => error);
        const during = await request(app).get("/api/semester/all");
        const failed = await failedImport;
        const afterwards = await request(app).get("/api/semester/all");

        assert.equal(during.status, 200);
        assert.deepEqual(during.body.data, initialSemesters);
        // The term might be in Bluejack's list; the import couldn't check, so it doesn't blame the file.
        assert.equal((failed as { status?: number } | null)?.status, 503);
        assert.match(String(failed?.message), /^Couldn't load the semester list from Bluejack \(Bluejack is down\)\./);
        assert.equal(afterwards.status, 200);
        assert.deepEqual(afterwards.body.data, initialSemesters);
        assert.equal(hits[LIST], 3, "one call to fill the cache, then the refresh and its retry");
    });

    it("keep the cached list when a refresh gets an unusable answer", async () => {
        await SemesterService.getAllSemesterData();
        rawAnswer = { status: 200, body: '[{"SemesterID":null,"Description":"Even Semester 2026/2027"}]' };
        const fresh = await SemesterService.getAllSemesterData({ fresh: true });

        assert.equal(fresh.usable, false, "a fresh lookup reports what Bluejack sent");
        assert.deepEqual((await SemesterService.getAllSemesterData()).data, initialSemesters);
    });

    it("report a Bluejack outage, not a bad file, when an import can't load a usable list", async () => {
        const unavailable = (detail: RegExp) => (error: { status?: number; message: string }) =>
            error.status === 503 && detail.test(error.message);

        failNext = 2; // nothing cached, and Bluejack is down
        await assert.rejects(ClassRosterService.importClassTransactionsFromCsv(classCsv(2610)),
            unavailable(/^Couldn't load the semester list from Bluejack \(Bluejack is down\)\. Please try again/));
        rawAnswer = { status: 200, body: "<html>Please sign in to the proxy</html>", type: "text/html" };
        await assert.rejects(ClassRosterService.importStudentEnrolmentsFromCsv(studentCsv(2610)),
            unavailable(/^Couldn't load the semester list from Bluejack\. Please try again/));

        // Only a short, one-line JSON message is shown as the reason.
        for (const message of ["x".repeat(201), "Bluejack is down\n    at SemesterController.Active"]) {
            rawAnswer = { status: 503, body: JSON.stringify({ message }) };
            await assert.rejects(ClassRosterService.importClassTransactionsFromCsv(classCsv(2610)),
                unavailable(/^Couldn't load the semester list from Bluejack\. Please try again in a few minutes\.$/));
        }
        rawAnswer = null;

        // A term code that can't be read is reported per row and needs no Bluejack lookup.
        hits = {};
        const invalidReport = await ClassRosterService.importClassTransactionsFromCsv(classCsv(1999));
        assert.equal(invalidReport.createdCount, 0);
        assert.equal(invalidReport.failedCount, 1);
        assert.equal(invalidReport.errors[0]?.line, 2);
        assert.match(invalidReport.errors[0]?.errors[0] ?? "", /term_code/);
        assert.equal(hits[LIST], undefined);
    });

    it("let a CSV import resolve semesters per row and pick up a semester Bluejack added after caching", async (t) => {
        const inserted = captureInserts(t);

        await ClassRosterService.importClassTransactionsFromCsv(classCsv(2610)); // caches the list
        semesters = [...initialSemesters, addedSemester];
        const multiSemesterCsv = csvBuffer([
            ["term_code", "lecturer_code", "lecturer_name", "course_code", "course_name", "class", "location"],
            [2610, "D5001", "Eka", "COMP6100001", "Software Engineering", "LA01", "Kemanggisan"],
            [2620, "D5002", "Budi", "COMP6100002", "Algorithms", "LA02", "Alam Sutera"],
        ]);
        const multiReport = await ClassRosterService.importClassTransactionsFromCsv(multiSemesterCsv);
        assert.equal(multiReport.createdCount, 2);
        assert.deepEqual(inserted.classTransaction[1]?.map((row) => row.semester_id), ["SEM-2610", "SEM-2620"]);

        // A term Bluejack has never heard of is reported per row after one fresh look.
        const unknown = await ClassRosterService.importClassTransactionsFromCsv(classCsv(2710));
        assert.equal(unknown.createdCount, 0);
        assert.equal(unknown.failedCount, 1);
        assert.match(unknown.errors[0]?.errors[0] ?? "", /unknown semester "2710"/);

        // An unparseable term fails row validation without asking Bluejack again.
        const before = hits[LIST];
        const malformed = await ClassRosterService.importClassTransactionsFromCsv(classCsv(1999));
        assert.equal(malformed.failedCount, 1);
        assert.equal(hits[LIST], before);
    });

    it("share one refresh between concurrent imports of a newly added semester", async (t) => {
        const inserted = captureInserts(t);
        await SemesterService.getAllSemesterData(); // caches the list
        semesters = [...initialSemesters, addedSemester];
        delayMs = 50;

        await Promise.all(Array.from({ length: 5 }, () => ClassRosterService.importClassTransactionsFromCsv(classCsv(2620))));

        assert.equal(hits[LIST], 2, "one call to fill the cache, one shared refresh");
        assert.deepEqual(inserted.classTransaction.map((rows) => rows[0]?.semester_id), Array(5).fill("SEM-2620"));
    });

    it("ask Bluejack once for an import that finds the list uncached", async (t) => {
        const inserted = captureInserts(t);
        semesters = [...initialSemesters, addedSemester];

        await ClassRosterService.importClassTransactionsFromCsv(classCsv(2620));
        assert.equal(hits[LIST], 1);
        assert.equal(inserted.classTransaction[0]?.[0]?.semester_id, "SEM-2620");

        SemesterService.clearCache();
        hits = {};
        const unknown = await ClassRosterService.importClassTransactionsFromCsv(classCsv(2710));
        assert.equal(unknown.failedCount, 1);
        assert.equal(hits[LIST], 1, "a list fetched for this import is already fresh");
    });
});

describe("CSV roster upload endpoints", () => {
    for (const [endpoint, model, csvFactory] of [
        ["upload-transaction-csv", "classTransaction", classCsv],
        ["upload-student-roster-csv", "studentListTransaction", studentCsv],
    ] as const) {
        it(`POST /api/user/admin/${endpoint} uses a semester Bluejack added after the list was cached`, async (t) => {
            const inserted = captureInserts(t);
            const upload = (term: number) =>
                request(app)
                    .post(`/api/user/admin/${endpoint}`)
                    .attach("file", csvFactory(term), { filename: "rows.csv", contentType: "text/csv" });

            assert.equal((await upload(2610)).status, 200); // caches the list
            semesters = [...initialSemesters, addedSemester];
            const response = await upload(2620);

            assert.equal(response.status, 200, JSON.stringify(response.body));
            assert.deepEqual(inserted[model].map((rows) => rows[0]?.semester_id), ["SEM-2610", "SEM-2620"]);
            assert.equal(hits[LIST], 2);
        });

        it(`POST /api/user/admin/${endpoint} answers 503 when Bluejack is down`, async (t) => {
            const inserted = captureInserts(t);
            const upload = () =>
                request(app)
                    .post(`/api/user/admin/${endpoint}`)
                    .attach("file", csvFactory(2610), { filename: "rows.csv", contentType: "text/csv" });

            failNext = 2;
            const down = await upload();
            assert.equal(down.status, 503);
            assert.match(down.body.errors, /^Couldn't load the semester list from Bluejack \(Bluejack is down\)\./);

            // A proxy's error page stays out of the message.
            rawAnswer = { status: 502, body: "<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>", type: "text/html" };
            const proxied = await upload();
            assert.equal(proxied.status, 503);
            assert.equal(proxied.body.errors, "Couldn't load the semester list from Bluejack. Please try again in a few minutes.");
            assert.deepEqual(inserted[model], []);
        });
    }
});

describe("SSO account resolution", () => {
    it("refuses an unbound identity without querying mutable identifiers", async (t) => {
        const original = prisma.user.findFirst;
        const originalUnique = prisma.user.findUnique;
        prisma.user.findFirst = (async () => {
            throw new Error("SSO resolution must not query mutable identity fields");
        }) as unknown as typeof original;
        prisma.user.findUnique = (async () => null) as unknown as typeof originalUnique;
        t.after(() => {
            prisma.user.findFirst = original;
            prisma.user.findUnique = originalUnique;
        });
        await assert.rejects(
            AuthService.resolveSsoAccount("11111111-2222-4333-8444-555555555555", "test-subject"),
            (error: { status?: number }) => error.status === 403,
        );
    });
});
