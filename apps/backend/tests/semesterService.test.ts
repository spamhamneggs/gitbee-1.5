import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET ??= "semester-service-test-secret";
const { prisma } = await import("../api/prisma/client.js");
const { default: SemesterService } = await import("../api/services/semester/semesterService.js");
const { default: ClassService } = await import("../api/services/class/classService.js");
const { externalApi } = await import("../api/utils/http/externalApi.js");
const { createLocalToken } = await import("../api/utils/auth/auth.js");
const { default: semesterRoutes } = await import("../api/routes/semester/semesterRoutes.js");

function stub(t: TestContext, target: object, method: string, replacement: unknown) {
    const model = target as Record<string, unknown>;
    const previous = model[method];
    model[method] = replacement;
    t.after(() => { model[method] = previous; });
}

function configure(t: TestContext, api: string) {
    SemesterService.clearCache();
    const previous = process.env.BLUEJACK_API;
    process.env.BLUEJACK_API = api;
    t.after(() => {
        SemesterService.clearCache();
        if (previous === undefined) delete process.env.BLUEJACK_API;
        else process.env.BLUEJACK_API = previous;
    });
}

test("local semesters combine both rosters and sort numeric parts of their identifiers", async (t) => {
    configure(t, "");
    t.mock.method(externalApi(), "get", async () => { throw new Error("Local operation must not call BLUEJACK"); });
    stub(t, prisma.classTransaction, "findMany", async () => [
        { semester_id: "2026-2" }, { semester_id: "2026-10" }, { semester_id: " " }
    ]);
    stub(t, prisma.studentListTransaction, "findMany", async () => [
        { semester_id: "2026-2" }, { semester_id: "2026-1" }
    ]);
    const list = await SemesterService.getAllSemesterData({ fresh: true });
    assert.equal(list.fromCache, false);
    assert.equal(list.usable, true);
    assert.deepEqual(list.data, [
        { SemesterID: "2026-1", Description: "Semester 2026-1" },
        { SemesterID: "2026-2", Description: "Semester 2026-2" },
        { SemesterID: "2026-10", Description: "Semester 2026-10" }
    ]);
    assert.deepEqual((await SemesterService.getCurrentSemesterData()).data,
        { SemesterId: "2026-10", Description: "Semester 2026-10" });
});

test("an empty local database returns successful empty semester responses over HTTP", async (t) => {
    configure(t, "");
    stub(t, prisma.classTransaction, "findMany", async () => []);
    stub(t, prisma.studentListTransaction, "findMany", async () => []);
    const user = {
        id: 1, name: "Semester Test", email: "semester@example.test", role: "Admin",
        user_type: "staff", student_id: null, lecturer_code: "D0001", binusian_id: null,
        credential_version: 0,
    };
    stub(t, prisma.user, "findUnique", async () => user);
    const token = createLocalToken(user).token;
    const app = express().use("/semester", semesterRoutes);
    await request(app).get("/semester/all").expect(401);
    const all = await request(app).get("/semester/all").auth(token, { type: "bearer" }).expect(200);
    assert.equal(all.body.status, true);
    assert.deepEqual(all.body.data, []);
    const active = await request(app).get("/semester/current").auth(token, { type: "bearer" }).expect(200);
    assert.equal(active.body.status, true);
    assert.equal(active.body.data, null);
});

test("configured BLUEJACK responses retain their original shape and do not query local semesters", async (t) => {
    configure(t, "https://semester.example/");
    const all = [{ SemesterID: "remote-id", Description: "Official semester" }];
    const active = { SemesterId: "remote-id", Description: "Official semester" };
    t.mock.method(externalApi(), "get", async (url: string) => ({ data: url.endsWith("/Active") ? active : all }));
    stub(t, prisma.classTransaction, "findMany", async () => { throw new Error("Unexpected local lookup"); });
    assert.deepEqual((await SemesterService.getAllSemesterData()).data, all);
    assert.deepEqual((await SemesterService.getCurrentSemesterData()).data, active);
});

test("a configured service outage remains an error instead of silently choosing another semester", async (t) => {
    configure(t, "https://semester.example/");
    t.mock.method(externalApi(), "get", async () => { throw new Error("Offline"); });
    assert.equal((await SemesterService.getAllSemesterData()).status, false);
    assert.equal((await SemesterService.getCurrentSemesterData()).status, false);
});

test("enrolments retain the course code even before class metadata has been imported", async (t) => {
    stub(t, prisma.studentListTransaction, "findMany", async () => [
        { id: 1, student_id: "001", student_name: "Student", course_code: "COMP1", class: "LA01", semester_id: "2026-1" }
    ]);
    stub(t, prisma.classTransaction, "findMany", async () => []);
    const result = await ClassService.listStudentClasses({ student_id: "001", semester_id: "2026-1" });
    assert.equal(result[0]?.course_code, "COMP1");
    assert.equal(result[0]?.lecturer_name, null);
});

test("local GUID semester IDs use deterministic identifier order, not inferred chronology", async (t) => {
    configure(t, "");
    const guid = "be992b30-4b38-4361-8404-25f2d6912754";
    stub(t, prisma.classTransaction, "findMany", async () => [{ semester_id: "SEM-2610" }, { semester_id: guid }]);
    stub(t, prisma.studentListTransaction, "findMany", async () => []);
    assert.deepEqual((await SemesterService.getAllSemesterData()).data, [
        { SemesterID: guid, Description: `Semester ${guid}` },
        { SemesterID: "SEM-2610", Description: "Semester SEM-2610" },
    ]);
    assert.deepEqual((await SemesterService.getCurrentSemesterData()).data,
        { SemesterId: "SEM-2610", Description: "Semester SEM-2610" });
});
