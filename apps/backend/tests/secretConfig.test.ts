// Task 8.2 (GB-07): fail fast when JWT_SECRET or DATABASE_URL uses missing,
// default, or weak secrets — especially in production.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { describe, it } from "node:test";
import {
    checkSecretConfig,
    validateDatabaseUrl,
    validateJwtSecret,
} from "../api/utils/auth/secretConfig.js";

describe("validateJwtSecret", () => {
    it("rejects missing, blank, and default change-me secrets in every environment", () => {
        for (const nodeEnv of [undefined, "development", "test", "production"]) {
            for (const bad of [undefined, "", "   ", "change-me", " CHANGE-ME "]) {
                assert.throws(
                    () => validateJwtSecret(bad, nodeEnv),
                    /JWT_SECRET/,
                    `env=${String(nodeEnv)} secret=${JSON.stringify(bad)}`,
                );
            }
        }
    });

    it("allows non-default dev/test secrets outside production", () => {
        assert.equal(validateJwtSecret("local-dev-secret-value", "development"), "local-dev-secret-value");
        assert.equal(validateJwtSecret("test-secret-value", undefined), "test-secret-value");
    });

    it("rejects short, placeholder, and low-entropy secrets in production", () => {
        for (const weak of [
            "too-short-secret-1234567890",
            "change-me-in-production-1234567890",
            "your-jwt-secret-should-be-replaced-1234",
            "secret-value-that-starts-with-secret-1234",
            "a".repeat(64),
            "1234567".repeat(8),
        ]) {
            assert.throws(
                () => validateJwtSecret(weak, "production"),
                /JWT_SECRET/,
                weak,
            );
        }
    });

    it("accepts strong random secrets in production", () => {
        const hexSecret = randomBytes(32).toString("hex");
        const base64Secret = randomBytes(32).toString("base64");
        assert.equal(validateJwtSecret(hexSecret, "production"), hexSecret);
        assert.equal(validateJwtSecret(base64Secret, "production"), base64Secret);
    });
});

describe("validateDatabaseUrl", () => {
    it("rejects missing, blank, and malformed URLs", () => {
        for (const bad of [undefined, "", "   ", "not-a-url"]) {
            assert.throws(() => validateDatabaseUrl(bad, "development"), /DATABASE_URL/);
            assert.throws(() => validateDatabaseUrl(bad, "production"), /DATABASE_URL/);
        }
    });

    it("rejects empty and default admin passwords in production", () => {
        for (const bad of [
            "mysql://root@mysql:3306/gitbee",
            "mysql://root:@mysql:3306/gitbee",
            "mysql://root:admin@mysql:3306/gitbee",
            "mysql://root:ADMIN@mysql:3306/gitbee",
            "mysql://root:%61dmin@mysql:3306/gitbee",
        ]) {
            assert.throws(() => validateDatabaseUrl(bad, "production"), /DATABASE_URL/, bad);
        }
    });

    it("accepts a strong password in production", () => {
        const strongUrl = `mysql://root:${randomBytes(24).toString("hex")}@mysql:3306/gitbee`;
        assert.equal(validateDatabaseUrl(strongUrl, "production"), strongUrl);
    });
});

describe("checkSecretConfig", () => {
    it("checks both JWT_SECRET and DATABASE_URL together", () => {
        const strongJwt = randomBytes(32).toString("hex");
        const strongDb = `mysql://root:${randomBytes(24).toString("hex")}@mysql:3306/gitbee`;

        assert.doesNotThrow(() => checkSecretConfig({
            NODE_ENV: "production",
            JWT_SECRET: strongJwt,
            DATABASE_URL: strongDb,
        }));
        assert.throws(() => checkSecretConfig({
            NODE_ENV: "production",
            JWT_SECRET: strongJwt,
            DATABASE_URL: "mysql://root:admin@mysql:3306/gitbee",
        }), /DATABASE_URL/);
        assert.throws(() => checkSecretConfig({
            NODE_ENV: "production",
            JWT_SECRET: "short",
            DATABASE_URL: strongDb,
        }), /JWT_SECRET/);
    });
});

describe("server startup", () => {
    const start = (env: Record<string, string>) => spawnSync(
        process.execPath,
        ["--import", "tsx", "api/index.ts"],
        {
            cwd: path.join(import.meta.dirname, ".."),
            env: { ...process.env, NODE_ENV: "production", PORT: "0", ...env },
            encoding: "utf8",
            // A server that starts instead of refusing would never exit.
            timeout: 60_000,
        },
    );
    const strongJwt = randomBytes(32).toString("hex");
    const strongDb = `mysql://root:${randomBytes(24).toString("hex")}@127.0.0.1:3306/gitbee`;

    it("refuses a weak JWT_SECRET", () => {
        const result = start({ JWT_SECRET: "short-secret", DATABASE_URL: strongDb });
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stderr, /JWT_SECRET must be at least/);
    });

    it("refuses the old admin database password", () => {
        const result = start({ JWT_SECRET: strongJwt, DATABASE_URL: "mysql://root:admin@127.0.0.1:3306/gitbee" });
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stderr, /DATABASE_URL must not use/);
    });

    it("exits cleanly on SIGTERM", { timeout: 60_000 }, async () => {
        const child = spawn(process.execPath, ["--import", "tsx", "api/index.ts"], {
            cwd: path.join(import.meta.dirname, ".."),
            env: { ...process.env, NODE_ENV: "production", PORT: "0", JWT_SECRET: strongJwt, DATABASE_URL: strongDb },
        });
        const exited = once(child, "exit");
        let output = "";
        child.stderr.on("data", (chunk) => { output += chunk; });
        await new Promise<void>((resolve) => child.stdout.on("data", (chunk) => {
            output += chunk;
            if (output.includes("Application is running")) resolve();
        }));
        child.kill("SIGTERM");
        // Exit code 0, not death by signal: the handler closed the server itself.
        assert.deepEqual(await exited, [0, null], output);
    });
});
