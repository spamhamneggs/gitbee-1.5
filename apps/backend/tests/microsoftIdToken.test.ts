import assert from "node:assert/strict";
import { describe, it } from "node:test";
import express from "express";
import request from "supertest";
import { generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";

process.env.JWT_SECRET = "microsoft-id-token-test-secret";
process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
process.env.COOKIE_NAME = "gitbee_token";

const { default: AuthService } = await import("../api/services/auth/authService.js");
const { createMicrosoftLoginHandler } = await import("../api/handlers/auth/authHandler.js");
const { verifyMicrosoftIdToken } = await import("../api/utils/auth/auth.js");

const tenantId = "11111111-2222-4333-8444-555555555555";
const clientId = "gitbee-client-id";
const issuer = `https://login.microsoftonline.com/${tenantId}/v2.0`;
const { privateKey, publicKey } = await generateKeyPair("RS256");
const { privateKey: otherPrivateKey } = await generateKeyPair("RS256");
const jwks: JWTVerifyGetKey = async () => publicKey;

const app = express();
app.use(express.json());
app.post("/login", createMicrosoftLoginHandler((token) =>
    verifyMicrosoftIdToken(token, { tenantId, clientId, jwks })
));

async function createToken(claims: Record<string, unknown> = {}, key = privateKey) {
    const token = new SignJWT({
        email: "student@example.com",
        name: "Student",
        ...claims,
    })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer(typeof claims.iss === "string" ? claims.iss : issuer)
        .setAudience(typeof claims.aud === "string" ? claims.aud : clientId)
        .setIssuedAt();
    token.setExpirationTime(typeof claims.exp === "number" ? claims.exp : "5m");
    return token.sign(key);
}

describe("Microsoft ID token verification", () => {
    it("accepts a valid signed token before resolving the GitBee account", async (t) => {
        let lookups = 0;
        t.mock.method(AuthService, "resolveSsoAccount", async (email: string) => {
            lookups += 1;
            assert.equal(email, "student@example.com");
            return {
                user: { id: 17, credential_version: 0 },
                isStaff: false,
                roles: ["Student"],
                nim: "2702000017",
                username: "",
            };
        });

        const response = await request(app)
            .post("/login")
            .send({ microsoft_token: await createToken() });

        assert.equal(response.status, 200);
        assert.equal(lookups, 1);
        assert.equal(response.body.data.session.authMethod, "sso");
    });

    it("rejects unsigned, incorrectly signed, expired, wrong-audience, and wrong-issuer tokens before lookup", async (t) => {
        let lookups = 0;
        t.mock.method(AuthService, "resolveSsoAccount", async () => {
            lookups += 1;
            throw new Error("Unverified token reached account lookup");
        });
        const unsignedHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
        const unsignedPayload = Buffer.from(JSON.stringify({
            iss: issuer,
            aud: clientId,
            exp: Math.floor(Date.now() / 1000) + 300,
            email: "student@example.com",
            name: "Student",
        })).toString("base64url");
        const unsigned = `${unsignedHeader}.${unsignedPayload}.`;
        const expired = await createToken({ exp: Math.floor(Date.now() / 1000) - 60 });
        const wrongAudience = await createToken({ aud: "another-client-id" });
        const wrongIssuer = await createToken({ iss: "https://login.microsoftonline.com/another-tenant/v2.0" });
        const differentKey = await createToken({}, otherPrivateKey);

        for (const token of [unsigned, differentKey, expired, wrongAudience, wrongIssuer]) {
            const response = await request(app).post("/login").send({ microsoft_token: token });
            assert.equal(response.status, 401);
            assert.equal(response.body.errors, "Invalid Microsoft ID token");
        }
        assert.equal(lookups, 0);
    });

    it("rejects missing tokens and fails closed when Microsoft SSO configuration is absent", async () => {
        const missing = await request(app).post("/login").send({});
        assert.equal(missing.status, 401);

        const unconfiguredApp = express();
        unconfiguredApp.use(express.json());
        unconfiguredApp.post("/login", createMicrosoftLoginHandler((token) =>
            verifyMicrosoftIdToken(token, { jwks })
        ));
        const unconfigured = await request(unconfiguredApp)
            .post("/login")
            .send({ microsoft_token: await createToken() });
        assert.equal(unconfigured.status, 401);
        assert.equal(unconfigured.body.errors, "Microsoft SSO is not configured");
    });
});
