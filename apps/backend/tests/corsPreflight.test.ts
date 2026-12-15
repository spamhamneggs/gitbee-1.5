// The CORS preflight lets the frontend at WEB_URL use only the methods the API
// routes use: GET, POST, PUT, PATCH and DELETE, not cors's default list, which
// adds HEAD.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import cors from "cors";
import express from "express";
import request from "supertest";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
process.env.JWT_SECRET ??= "cors-preflight-test-secret";
process.env.WEB_URL = "https://gitbee.example";
const { corsOptions } = await import("../api/utils/http/corsOptions.js");
const { resourceRoutes } = await import("../api/routes/Routes.js");

const allowedMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const app = express();
app.use(cors(corsOptions()));

const preflight = (method: string) => request(app)
    .options("/api/auth/login-local")
    .set("Origin", "https://gitbee.example")
    .set("Access-Control-Request-Method", method)
    .set("Access-Control-Request-Headers", "content-type");

describe("CORS preflight", () => {
    it("allows only GET, POST, PUT, PATCH and DELETE, whatever method is asked for", async () => {
        for (const method of [...allowedMethods, "HEAD", "OPTIONS", "TRACE"]) {
            const response = await preflight(method);
            assert.equal(response.status, 200, method);
            assert.equal(response.headers["access-control-allow-methods"], allowedMethods.join(","), method);
            assert.equal(response.headers["access-control-allow-origin"], "https://gitbee.example", method);
            assert.equal(response.headers["access-control-allow-credentials"], "true", method);
        }
    });

    it("allows every method the API routes use", () => {
        const used = new Set(Object.values(resourceRoutes).flatMap((router) =>
            (router.stack as { route?: { methods: Record<string, boolean> } }[])
                .flatMap((layer) => Object.keys(layer.route?.methods ?? {}))
                .map((method) => method.toUpperCase())));
        for (const method of used) {
            assert.ok(allowedMethods.includes(method), `${method} is routed but not allowed by CORS`);
        }
    });

    it("is the config api/index.ts uses", async () => {
        const source = await readFile(new URL("../api/index.ts", import.meta.url), "utf8");
        assert.match(source, /^app\.use\(cors\(corsOptions\(\)\)\);\r?$/m);
        assert.equal(source.match(/\bcors\(/g)?.length, 1, "api/index.ts sets up CORS more than once");
    });
});
