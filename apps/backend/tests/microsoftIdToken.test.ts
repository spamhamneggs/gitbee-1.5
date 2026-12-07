import assert from "node:assert/strict";
import { describe, it } from "node:test";
import express from "express";
import request from "supertest";
import { exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";

process.env.JWT_SECRET = "microsoft-id-token-test-secret";
process.env.DATABASE_URL = "mysql://test:test@127.0.0.1:3306/test";
process.env.COOKIE_NAME = "gitbee_token";

const { default: AuthService } = await import("../api/services/auth/authService.js");
const { default: AtlantisService } = await import("../api/services/atlantis/atlantisService.js");
const { prisma } = await import("../api/prisma/client.js");
const { createMicrosoftLoginHandler } = await import("../api/handlers/auth/authHandler.js");
const { verifyMicrosoftIdToken } = await import("../api/utils/auth/auth.js");
const { errorHandler } = await import("../api/middlewares/errorMiddleware.js");

const tenantId = "11111111-2222-4333-8444-555555555555";
const secondTenantId = "22222222-3333-4444-8555-666666666666";
const clientId = "gitbee-client-id";
const issuer = `https://login.microsoftonline.com/${tenantId}/v2.0`;
const { privateKey, publicKey } = await generateKeyPair("RS256");
const { privateKey: otherPrivateKey } = await generateKeyPair("RS256");
const { privateKey: unexpectedAlgorithmKey } = await generateKeyPair("RS384");
const jwks: JWTVerifyGetKey = async () => publicKey;

const app = express();
app.use(express.json());
app.post("/login", createMicrosoftLoginHandler((token) =>
    verifyMicrosoftIdToken(token, { tenantId, clientId, jwks })
));
app.use(errorHandler);

function createMultiTenantApp(homeTenantId: string) {
    const multiTenantApp = express();
    multiTenantApp.use(express.json());
    multiTenantApp.post("/login", createMicrosoftLoginHandler((token) =>
        verifyMicrosoftIdToken(token, {
            tenantId: "common",
            clientId,
            jwks,
            discovery: {
                issuer: "https://login.microsoftonline.com/{tenantid}/v2.0",
                jwksUri: "https://login.microsoftonline.com/common/discovery/v2.0/keys",
            },
            allowedTenantIds: [tenantId, secondTenantId],
            homeTenantId,
        })
    ));
    multiTenantApp.use(errorHandler);
    return multiTenantApp;
}

async function createToken(
    claims: Record<string, unknown> = {},
    key = privateKey,
    kid?: string,
) {
    const header = { alg: "RS256", ...(kid ? { kid } : {}) };
    const audience = claims.aud;
    const token = new SignJWT({
        email: "student@example.com",
        name: "Student",
        tid: tenantId,
        oid: "test-microsoft-subject",
        sub: "test-microsoft-subject",
        ...claims,
    })
        .setProtectedHeader(header)
        .setIssuer(typeof claims.iss === "string" ? claims.iss : issuer)
        .setAudience(
            typeof audience === "string" ||
            (Array.isArray(audience) && audience.every((value) => typeof value === "string"))
                ? audience
                : clientId,
        )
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

        for (const aud of [clientId]) {
            const microsoftIdToken = await createToken({ aud });
            const response = await request(app)
                .post("/login")
                .send({ microsoft_token: microsoftIdToken });

            assert.equal(response.status, 200);
            assert.equal(response.body.data.session.authMethod, "sso");
            assert.equal(response.body.data.MicrosoftToken, "");
            assert.ok(!JSON.stringify(response.body).includes(microsoftIdToken));
            const cookieToken = response.headers["set-cookie"]![0]!.split(";")[0]!.split("=")[1]!;
            const sessionClaims = JSON.parse(Buffer.from(cookieToken.split(".")[1]!, "base64url").toString());
            assert.equal(sessionClaims.microsoftToken, "");
        }
        assert.equal(lookups, 1);
    });

    it("uses Entra oid as the binding subject and rejects tokens without it", async () => {
        const token = await createToken({ oid: "entra-object-id", sub: "pairwise-subject" });
        const verified = await verifyMicrosoftIdToken(token, { tenantId, clientId, jwks });
        assert.equal(verified.subject, "entra-object-id");
        assert.equal(verified.isHomeTenant, true);

        await assert.rejects(
            verifyMicrosoftIdToken(await createToken({ oid: null }), { tenantId, clientId, jwks }),
            { name: "Error" },
        );
    });

    it("rejects unsigned, non-RS256, incorrectly signed, expired, wrong-audience, and wrong-issuer tokens before lookup", async (t) => {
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
        const hs256 = await new SignJWT({ email: "student@example.com" })
            .setProtectedHeader({ alg: "HS256" })
            .setIssuer(issuer)
            .setAudience(clientId)
            .setIssuedAt()
            .setExpirationTime("5m")
            .sign(new TextEncoder().encode("test-hmac-secret"));
        const rs384 = await new SignJWT({ email: "student@example.com" })
            .setProtectedHeader({ alg: "RS384" })
            .setIssuer(issuer)
            .setAudience(clientId)
            .setIssuedAt()
            .setExpirationTime("5m")
            .sign(unexpectedAlgorithmKey);
        const expired = await createToken({ exp: Math.floor(Date.now() / 1000) - 60 });
        const wrongAudience = await createToken({ aud: "another-client-id" });
        const additionalAudience = await createToken({ aud: [clientId, "another-client-id"] });
        const wrongAudienceArray = await createToken({ aud: ["another-client-id", "still-not-this-client"] });
        const wrongIssuer = await createToken({ iss: "https://login.microsoftonline.com/another-tenant/v2.0" });
        const differentKey = await createToken({}, otherPrivateKey);
        const missingExpiration = await new SignJWT({
            email: "student@example.com",
            name: "Student",
        })
            .setProtectedHeader({ alg: "RS256" })
            .setIssuer(issuer)
            .setAudience(clientId)
            .setIssuedAt()
            .sign(privateKey);

        for (const token of [
            unsigned, hs256, rs384, differentKey, expired, missingExpiration,
            wrongAudience, additionalAudience, wrongAudienceArray, wrongIssuer,
        ]) {
            const response = await request(app).post("/login").send({ microsoft_token: token });
            assert.equal(response.status, 401);
            assert.equal(response.body.errors, "Invalid Microsoft ID token");
        }
        assert.equal(lookups, 0);
    });

    it("falls back to a valid preferred_username for malformed email claims without throwing", async (t) => {
        const lookups: string[] = [];
        t.mock.method(AuthService, "resolveSsoAccount", async (email: string) => {
            lookups.push(email);
            return {
                user: { id: 17, credential_version: 0 },
                isStaff: false,
                roles: ["Student"],
                nim: "2702000017",
                username: "",
            };
        });

        for (const email of ["", "   ", null, 123, ["student@example.com"]]) {
            const response = await request(app).post("/login").send({
                microsoft_token: await createToken({
                    email,
                    preferred_username: " fallback@example.com ",
                }),
            });
            assert.equal(response.status, 200);
            assert.equal(response.body.data.session.email, "fallback@example.com");
        }

        for (const preferred_username of ["", "   ", null, 123, ["not-a-string"]]) {
            const response = await request(app).post("/login").send({
                microsoft_token: await createToken({
                    email: " primary@example.com ",
                    preferred_username,
                }),
            });
            assert.equal(response.status, 200);
            assert.equal(response.body.data.session.email, "primary@example.com");
        }

        assert.equal(lookups.length, 10);
        assert.ok(lookups.every((email) => email === "fallback@example.com" || email === "primary@example.com"));
    });

    it("rejects tokens with no usable email and tolerates small expiration clock skew", async (t) => {
        let lookups = 0;
        t.mock.method(AuthService, "resolveSsoAccount", async () => {
            lookups += 1;
            return {
                user: { id: 17, credential_version: 0 },
                isStaff: false,
                roles: ["Student"],
                nim: "2702000017",
                username: "",
            };
        });

        for (const claims of [
            { email: " ", preferred_username: "   " },
            { email: null, preferred_username: null },
            { email: undefined, preferred_username: undefined },
        ]) {
            const response = await request(app).post("/login").send({
                microsoft_token: await createToken(claims),
            });
            assert.equal(response.status, 401);
            assert.equal(response.body.errors, "Invalid Microsoft ID token");
        }

        const justExpired = await createToken({ exp: Math.floor(Date.now() / 1000) - 5 });
        const skewed = await request(app).post("/login").send({ microsoft_token: justExpired });
        assert.equal(skewed.status, 200);
        assert.equal(lookups, 1);

        const malformedName = await request(app).post("/login").send({
            microsoft_token: await createToken({ name: 123 }),
        });
        assert.equal(malformedName.status, 401);
        assert.equal(lookups, 1);
    });

    it("normalizes tenant IDs and authority URLs without network discovery", async (t) => {
        let networkRequests = 0;
        t.mock.method(globalThis, "fetch", async () => {
            networkRequests += 1;
            throw new Error("Microsoft discovery should not be requested by this test");
        });
        const forms = [
            tenantId,
            `https://login.microsoftonline.com/${tenantId}`,
            `https://login.microsoftonline.com/${tenantId}/`,
            `https://login.microsoftonline.com/${tenantId}/v2.0`,
            `https://login.microsoftonline.com/${tenantId}/v2.0/`,
        ];
        const token = await createToken();
        for (const configuredTenant of forms) {
            const verified = await verifyMicrosoftIdToken(token, {
                tenantId: configuredTenant,
                clientId,
                jwks,
            });
            assert.equal(verified.email, "student@example.com");
            assert.equal(verified.isHomeTenant, true);
        }

        const tokenTenantId = "99999999-8888-4777-8666-555555555555";
        const tenantIssuer = `https://login.microsoftonline.com/${tokenTenantId}/v2.0`;
        const tenantToken = await createToken({ iss: tenantIssuer, tid: tokenTenantId });
        for (const tenant of ["common", "organizations"]) {
            const verified = await verifyMicrosoftIdToken(tenantToken, {
                tenantId: tenant,
                clientId,
                jwks,
                discovery: {
                    issuer: "https://login.microsoftonline.com/{tenantid}/v2.0",
                    jwksUri: "https://login.microsoftonline.com/common/discovery/v2.0/keys",
                },
                allowedTenantIds: [tokenTenantId],
                homeTenantId: tokenTenantId,
            });
            assert.equal(verified.email, "student@example.com");
            assert.equal(verified.isHomeTenant, true);
        }
        await assert.rejects(
            verifyMicrosoftIdToken(await createToken({
                iss: `https://login.microsoftonline.com/common/v2.0`,
                tid: tokenTenantId,
            }), {
                tenantId: "common",
                clientId,
                jwks,
                discovery: {
                    issuer: "https://login.microsoftonline.com/{tenantid}/v2.0",
                    jwksUri: "https://login.microsoftonline.com/common/discovery/v2.0/keys",
                },
                allowedTenantIds: [tokenTenantId],
            }),
            { name: "Error" },
        );

        for (const invalidTenant of [
            "   ",
            "http://login.microsoftonline.com/example-tenant",
            "https://example.com/example-tenant",
            `https://login.microsoftonline.com/${tenantId}//v2.0`,
            `https://login.microsoftonline.com/${tenantId}/v2.0/v2.0`,
            `https://login.microsoftonline.com/${tenantId}?next=example`,
        ]) {
            await assert.rejects(
                verifyMicrosoftIdToken(token, { tenantId: invalidTenant, clientId, jwks }),
                { name: "MicrosoftSsoConfigurationError" },
            );
        }
        assert.equal(networkRequests, 0);
    });

    it("uses canonical discovery metadata for tenant-domain authorities", async () => {
        const canonicalTenantId = "99999999-8888-4777-8666-555555555555";
        const canonicalIssuer = `https://login.microsoftonline.com/${canonicalTenantId}/v2.0`;
        const token = await createToken({ iss: canonicalIssuer, tid: canonicalTenantId });
        const verified = await verifyMicrosoftIdToken(token, {
            tenantId: "contoso.onmicrosoft.com",
            clientId,
            jwks,
            discovery: {
                issuer: canonicalIssuer,
                jwksUri: `https://login.microsoftonline.com/${canonicalTenantId}/discovery/v2.0/keys`,
            },
            allowedTenantIds: [canonicalTenantId],
        });
        assert.equal(verified.tenantId, canonicalTenantId);
    });

    it("requires a pre-provisioned binding for existing accounts", async (t) => {
        let atlantisLookups = 0;
        t.mock.method(AtlantisService, "getAtlantisData", async () => {
            atlantisLookups += 1;
            return { status: true, data: { NIM: "2702000017" } };
        });
        const findFirst = prisma.user.findFirst;
        const findUnique = prisma.user.findUnique;
        let fallbackLookups = 0;
        t.after(() => {
            prisma.user.findFirst = findFirst;
            prisma.user.findUnique = findUnique;
        });

        let account: {
            id: number;
            lecturer_code: string;
            student_id: string | null;
            binusian_id: string | null;
            email: string;
            role: string;
            user_type: string;
            credential_version: number;
            microsoft_tenant_id: string | null;
            microsoft_subject: string | null;
        } = {
            id: 17,
            lecturer_code: "D5017",
            student_id: null,
            binusian_id: null,
            email: "admin@example.com",
            role: "Admin",
            user_type: "staff",
            credential_version: 0,
            microsoft_tenant_id: tenantId,
            microsoft_subject: "immutable-subject",
        };
        prisma.user.findUnique = (async ({ where }: {
            where: { microsoft_tenant_id_microsoft_subject: { microsoft_tenant_id: string; microsoft_subject: string } };
        }) => {
            const identity = where.microsoft_tenant_id_microsoft_subject;
            return account.microsoft_tenant_id === identity.microsoft_tenant_id &&
                account.microsoft_subject === identity.microsoft_subject
                ? account
                : null;
        }) as typeof prisma.user.findUnique;
        prisma.user.findFirst = (async () => {
            fallbackLookups += 1;
            return account;
        }) as typeof prisma.user.findFirst;

        const resolved = await AuthService.resolveSsoAccount(
            "admin@example.com",
            tenantId,
            "immutable-subject",
            true,
        );
        assert.equal(resolved.user?.id, 17);
        assert.deepEqual(resolved.roles, ["Admin", "Lecturer"]);
        assert.equal(atlantisLookups, 0);
        assert.equal(fallbackLookups, 0);

        account = { ...account, email: "former-email@example.com" };
        const resolvedByBinding = await AuthService.resolveSsoAccount(
            "new-email@example.com",
            tenantId,
            "immutable-subject",
            true,
        );
        assert.equal(resolvedByBinding.user?.id, 17);
        assert.equal(atlantisLookups, 0);
        assert.equal(fallbackLookups, 0);

        account = { ...account, microsoft_tenant_id: null, microsoft_subject: null };
        await assert.rejects(
            AuthService.resolveSsoAccount("admin@example.com", tenantId, "immutable-subject", true),
            (error: unknown) => error instanceof Error &&
                error.message === "Microsoft account is not linked to this GitBee account. Please contact an administrator.",
        );

        account = { ...account, microsoft_tenant_id: "another-tenant", microsoft_subject: "immutable-subject" };
        await assert.rejects(
            AuthService.resolveSsoAccount("admin@example.com", tenantId, "immutable-subject", true),
            (error: unknown) => error instanceof Error &&
                error.message === "Microsoft account is not linked to this GitBee account. Please contact an administrator.",
        );

        account = { ...account, microsoft_tenant_id: tenantId, microsoft_subject: "different-subject" };
        await assert.rejects(
            AuthService.resolveSsoAccount("admin@example.com", tenantId, "immutable-subject", true),
            (error: unknown) => error instanceof Error &&
                error.message === "Microsoft account is not linked to this GitBee account. Please contact an administrator.",
        );
    });

    it("does not let another allowed tenant claim an unbound privileged account by email", async (t) => {
        const unboundAdmin = {
            id: 18,
            lecturer_code: "D5018",
            student_id: null,
            binusian_id: null,
            email: "admin@example.com",
            role: "Admin",
            user_type: "staff",
            credential_version: 0,
            microsoft_tenant_id: null,
            microsoft_subject: null,
        };
        let atlantisLookups = 0;
        t.mock.method(AtlantisService, "getAtlantisData", async () => {
            atlantisLookups += 1;
            return { status: true, data: { KodeDosen: "D5018" } };
        });
        const findFirst = prisma.user.findFirst;
        const findUnique = prisma.user.findUnique;
        const updateMany = prisma.user.updateMany;
        let fallbackLookups = 0;
        let bindingWrites = 0;
        prisma.user.findUnique = (async () => null) as typeof prisma.user.findUnique;
        prisma.user.findFirst = (async () => {
            fallbackLookups += 1;
            return unboundAdmin;
        }) as typeof prisma.user.findFirst;
        prisma.user.updateMany = (async () => {
            bindingWrites += 1;
            return { count: 1 };
        }) as typeof prisma.user.updateMany;
        t.after(() => {
            prisma.user.findFirst = findFirst;
            prisma.user.findUnique = findUnique;
            prisma.user.updateMany = updateMany;
        });

        const multiTenantApp = createMultiTenantApp(tenantId);
        const token = await createToken({
            email: "admin@example.com",
            iss: `https://login.microsoftonline.com/${secondTenantId}/v2.0`,
            tid: secondTenantId,
        });
        const response = await request(multiTenantApp)
            .post("/login")
            .send({ microsoft_token: token });

        assert.equal(response.status, 403);
        assert.equal(
            response.body.errors,
            "Microsoft account is not linked to this GitBee account. Please contact an administrator.",
        );
        assert.equal(bindingWrites, 0);
        assert.equal(atlantisLookups, 0);
        assert.equal(fallbackLookups, 0);
    });

    it("blocks Atlantis student onboarding from another allowed tenant", async (t) => {
        let atlantisLookups = 0;
        t.mock.method(AtlantisService, "getAtlantisData", async () => {
            atlantisLookups += 1;
            return { status: true, data: { NIM: "2702000001" } };
        });
        const findUnique = prisma.user.findUnique;
        const findFirst = prisma.user.findFirst;
        prisma.user.findUnique = (async () => null) as typeof prisma.user.findUnique;
        prisma.user.findFirst = (async () => null) as typeof prisma.user.findFirst;
        t.after(() => {
            prisma.user.findUnique = findUnique;
            prisma.user.findFirst = findFirst;
        });

        const token = await createToken({
            email: "home-tenant-student@example.com",
            iss: `https://login.microsoftonline.com/${secondTenantId}/v2.0`,
            tid: secondTenantId,
        });
        const response = await request(createMultiTenantApp(tenantId))
            .post("/login")
            .send({ microsoft_token: token });

        assert.equal(response.status, 403);
        assert.equal(response.headers["set-cookie"], undefined);
        assert.equal(atlantisLookups, 0);
    });

    it("reuses the cached remote JWKS resolver across logins", async (t) => {
        const cacheTenantId = "77777777-8888-4999-8aaa-aaaaaaaaaaaa";
        const keyId = "cached-test-key";
        const jwk = await exportJWK(publicKey);
        Object.assign(jwk, { kid: keyId, use: "sig", alg: "RS256" });
        let fetches = 0;
        t.mock.method(globalThis, "fetch", async () => {
            fetches += 1;
            return new Response(JSON.stringify({ keys: [jwk] }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        });

        for (let index = 0; index < 2; index += 1) {
            const cacheIssuer = `https://login.microsoftonline.com/${cacheTenantId}/v2.0`;
            const token = await createToken({
                iss: cacheIssuer,
                tid: cacheTenantId,
            }, privateKey, keyId);
            const verified = await verifyMicrosoftIdToken(token, {
                tenantId: cacheTenantId,
                clientId,
            });
            assert.equal(verified.email, "student@example.com");
        }
        assert.equal(fetches, 1);
    });

    it("rejects a signing key scoped to a different issuer", async (t) => {
        const cacheTenantId = "77777777-8888-4999-8aaa-bbbbbbbbbbbb";
        const keyId = "issuer-scoped-key";
        const jwk = await exportJWK(publicKey);
        Object.assign(jwk, {
            kid: keyId,
            use: "sig",
            alg: "RS256",
            issuer: "https://login.microsoftonline.com/another-tenant/v2.0",
        });
        t.mock.method(globalThis, "fetch", async () => new Response(
            JSON.stringify({ keys: [jwk] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        ));

        const cacheIssuer = `https://login.microsoftonline.com/${cacheTenantId}/v2.0`;
        const token = await createToken({ iss: cacheIssuer, tid: cacheTenantId }, privateKey, keyId);
        await assert.rejects(
            verifyMicrosoftIdToken(token, { tenantId: cacheTenantId, clientId }),
            { name: "Error" },
        );
    });

    it("returns generic errors for JWKS outages and malformed request bodies", async () => {
        const unavailableApp = express();
        unavailableApp.use(express.json());
        unavailableApp.post("/login", createMicrosoftLoginHandler((token) =>
            verifyMicrosoftIdToken(token, {
                tenantId,
                clientId,
                jwks: async () => { throw new TypeError("internal network detail"); },
            })
        ));
        const outage = await request(unavailableApp)
            .post("/login")
            .send({ microsoft_token: await createToken() });
        assert.equal(outage.status, 503);
        assert.equal(outage.body.errors, "Microsoft identity service is temporarily unavailable");
        assert.ok(!JSON.stringify(outage.body).includes("internal network detail"));

        for (const [body, expectedStatus] of [
            [undefined, 401],
            [null, 400],
            [{}, 401],
            [{ microsoftToken: "token" }, 401],
            [{ microsoft_token: "" }, 401],
            [{ microsoft_token: "   " }, 401],
            [{ microsoft_token: 123 }, 400],
            [{ microsoft_token: {} }, 400],
            [{ microsoft_token: "not-a-jwt" }, 401],
        ] as const) {
            const call = request(app).post("/login");
            const response = body === undefined
                ? await call
                : body === null
                    ? await call.set("Content-Type", "application/json").send("null")
                    : await call.send(body);
            assert.equal(response.status, expectedStatus);
            assert.ok(!JSON.stringify(response.body).includes("JOSE"));
        }
    });

    it("does not return internal account-resolution errors to Microsoft login callers", async (t) => {
        t.mock.method(console, "error", () => {});
        t.mock.method(AuthService, "resolveSsoAccount", async () => {
            throw new Error("internal database connection details");
        });
        const response = await request(app)
            .post("/login")
            .send({ microsoft_token: await createToken() });

        assert.equal(response.status, 500);
        assert.equal(response.body.errors, "Internal server error");
        assert.ok(!JSON.stringify(response.body).includes("database connection details"));
    });

    it("rejects missing tokens and fails closed when Microsoft SSO configuration is absent or whitespace", async () => {
        const missing = await request(app).post("/login").send({});
        assert.equal(missing.status, 401);

        const unconfiguredApp = express();
        unconfiguredApp.use(express.json());
        unconfiguredApp.post("/login", createMicrosoftLoginHandler());
        const originalTenant = process.env.MICROSOFT_TENANT_ID;
        const originalClient = process.env.MICROSOFT_CLIENT_ID;
        try {
            delete process.env.MICROSOFT_TENANT_ID;
            delete process.env.MICROSOFT_CLIENT_ID;
            const missingConfiguration = await request(unconfiguredApp)
                .post("/login")
                .send({ microsoft_token: await createToken() });
            assert.equal(missingConfiguration.status, 401);
            assert.equal(missingConfiguration.body.errors, "Microsoft SSO is not configured");

            process.env.MICROSOFT_TENANT_ID = "   ";
            process.env.MICROSOFT_CLIENT_ID = "   ";
            const whitespaceConfiguration = await request(unconfiguredApp)
                .post("/login")
                .send({ microsoft_token: await createToken() });
            assert.equal(whitespaceConfiguration.status, 401);
            assert.equal(whitespaceConfiguration.body.errors, "Microsoft SSO is not configured");
        } finally {
            if (originalTenant === undefined) delete process.env.MICROSOFT_TENANT_ID;
            else process.env.MICROSOFT_TENANT_ID = originalTenant;
            if (originalClient === undefined) delete process.env.MICROSOFT_CLIENT_ID;
            else process.env.MICROSOFT_CLIENT_ID = originalClient;
        }
    });
});
