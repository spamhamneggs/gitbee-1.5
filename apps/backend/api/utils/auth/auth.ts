import jwt from "jsonwebtoken"
import dotenv from "dotenv"
import type { Request, Response } from "express"
import { createRemoteJWKSet, customFetch, jwtVerify, type JWTVerifyGetKey } from "jose"
import { sendErrorResponse } from "../response/response.js"
dotenv.config()
const secret = process.env.JWT_SECRET
if (!secret) {
    throw new Error("JWT_SECRET is not configured")
}

const addHour = (hour: number) => {
    const now = new Date();
    now.setTime(now.getTime() + (hour * 60 * 60 * 1000))
    return now;
}
export const createToken = (
    nim: string,
    username: string,
    name: string,
    email: string,
    role: string[],
    microsoftToken: string,
    messier_id?: string,
    activeRole?: string,
    userId?: number,
    credentialVersion = 0,
    unprovisionedStudent = false,
    microsoftTenantId = "",
    microsoftSubject = "",
    ) => {
    const expire = Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 7);
    const token = jwt.sign({
        exp: expire,
        nim: nim,
        role: role,
        binusianId: username,
        name: name.toUpperCase(),
        email: email.toLowerCase(),
        messier_id: messier_id,
        activeRole: activeRole,
        authMethod: "sso",
        ...(userId !== undefined ? { userId, credentialVersion } : {}),
        ...(unprovisionedStudent ? { unprovisionedStudent: true } : {}),
        microsoftToken: microsoftToken,
        ...(microsoftTenantId.trim() && microsoftSubject.trim() ? {
            ssoVerificationVersion: 2,
            microsoftTenantId,
            microsoftSubject,
        } : {}),
    }, secret);
    return {
        token,
        expires: addHour(168),
    }
}

// utils/auth/localAccountSql.ts repeats these rules in SQL for the admin
// account lists, and tests/localAccountSql.mysql.test.ts checks that the two
// agree. Change them together.
export const getLocalRoles = (user: {
    role: string;
    user_type: string | null;
}): string[] => {
    if (isLocalStudent(user)) {
        return ["Student"];
    }
    if ((user.user_type !== null && user.user_type.trim().toLowerCase() !== "staff") ||
        !["Lecturer", "Admin", "SCC", "HoP"].includes(user.role)) {
        return [];
    }
    if (user.role === "Lecturer") {
        return ["Lecturer"];
    }
    return [user.role, "Lecturer"];
}

function isLocalStudent(user: { role: string; user_type: string | null }): boolean {
    return user.role === "Student" || user.user_type?.trim().toLowerCase() === "student";
}

export const getLocalNim = (user: {
    role: string;
    user_type: string | null;
    student_id: string | null;
    lecturer_code: string | null;
}): string => {
    return isLocalStudent(user) ? user.student_id ?? "" : user.lecturer_code ?? "";
}

export const createLocalToken = (user: {
    id: number;
    email: string;
    name: string;
    role: string;
    user_type: string | null;
    student_id: string | null;
    binusian_id: string | null;
    lecturer_code: string | null;
    credential_version?: number;
}, activeRole?: string): { token: string; expires: Date } => {
    const expire = Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 7);
    const roles = getLocalRoles(user);
    if (roles.length === 0 || (activeRole !== undefined && !roles.includes(activeRole))) {
        throw new Error("Invalid local account role");
    }
    return {
        token: jwt.sign({
            exp: expire,
            userId: user.id,
            nim: getLocalNim(user),
            binusianId: user.binusian_id ?? "",
            name: user.name.toUpperCase(),
            email: user.email.toLowerCase(),
            role: roles,
            activeRole: activeRole ?? roles[0],
            authMethod: "local",
            credentialVersion: user.credential_version ?? 0,
            microsoftToken: "",
            user_type: user.user_type,
        }, secret),
        expires: addHour(168),
    };
}

export const verifyToken = (token: string) : {
    status: boolean,
    data: unknown,
} => {
    try {
        const verified = jwt.verify(token, secret);
        return {
            status: true,
            data: verified
        }
    } catch (error) {
        return {
            status: false,
            data: error
        }
    }
}

export interface AuthClaims extends jwt.JwtPayload {
    email: string;
    role: string[];
    userId?: number;
    nim?: string;
    authMethod?: "sso" | "local";
    unprovisionedStudent?: boolean;
}

export const normalizeRoles = (value: unknown): string[] | null => {
    const values = Array.isArray(value) ? value : [value];
    const normalized: string[] = [];
    for (const value of values) {
        if (typeof value !== "string") return null;
        const roles = value.split(",");
        const trimmedRoles = roles.map((role) => role.trim());
        if (trimmedRoles.some((role) =>
            role === "" || role === "__proto__" || role === "constructor" || role === "prototype"
        )) return null;
        normalized.push(...trimmedRoles);
    }
    return normalized.length > 0 ? [...new Set(normalized)] : null;
}

export const getVerifiedAuthClaims = (req: Request): AuthClaims | null => {
    const cookieName = process.env.COOKIE_NAME ?? "gitbee_token";
    const cookieToken = req.cookies?.[cookieName];
    const bearerToken = req.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const token = typeof cookieToken === "string" && cookieToken.length > 0
        ? cookieToken
        : bearerToken;
    if (!token) return null;

    const verified = verifyToken(token);
    if (!verified.status || typeof verified.data !== "object" || verified.data === null || Array.isArray(verified.data)) {
        return null;
    }

    const payload = verified.data as jwt.JwtPayload;
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) ||
        payload.exp <= Math.floor(Date.now() / 1000)) {
        return null;
    }
    const email = typeof payload.email === "string" ? payload.email.trim() : "";
    const hasValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const userId = payload.userId;
    const hasValidUserId = typeof userId === "number" && Number.isSafeInteger(userId) && userId > 0;
    const hasValidNim = typeof payload.nim === "string" && payload.nim.trim() !== "";
    if (!hasValidEmail || (userId !== undefined && !hasValidUserId) || (!hasValidUserId && !hasValidNim)) {
        return null;
    }

    const roleClaim = payload.role ?? payload.roles;
    const role = normalizeRoles(roleClaim);
    if (!role) return null;

    return { ...payload, email, role, ...(hasValidUserId ? { userId } : {}) };
}

export const rejectSession = (req: Request, res: Response) => {
    const cookieName = process.env.COOKIE_NAME ?? "gitbee_token";
    if (req.cookies?.[cookieName] !== undefined) {
        res.clearCookie(cookieName, { path: "/" });
    }
    return sendErrorResponse(res, "Unauthorized", 401);
};

// Only use claims from a verified session. Choosing a role keeps its original expiry.
export const createRoleToken = (
    payload: jwt.JwtPayload & { exp: number },
    role: string,
    authMethod: "sso" | "local",
) => ({
    token: jwt.sign({ ...payload, activeRole: role, authMethod }, secret),
    expires: new Date(payload.exp * 1000),
});

export interface MicrosoftTokenPayload {
    email?: unknown;
    preferred_username?: unknown;
    name?: unknown;
    tid?: unknown;
    oid?: unknown;
    sub?: unknown;
    iss?: unknown;
    aud?: unknown;
    exp?: unknown;
}

export class MicrosoftSsoConfigurationError extends Error {
    constructor() {
        super("Microsoft SSO is not configured");
        this.name = "MicrosoftSsoConfigurationError";
    }
}

export class MicrosoftJwksUnavailableError extends Error {
    constructor() {
        super("Microsoft signing keys are temporarily unavailable");
        this.name = "MicrosoftJwksUnavailableError";
    }
}

export interface MicrosoftIdTokenVerifierOptions {
    tenantId?: string;
    homeTenantId?: string;
    clientId?: string;
    jwks?: JWTVerifyGetKey;
    discovery?: {
        issuer: string;
        jwksUri: string;
    };
    allowedTenantIds?: string[];
}

const remoteJwks = new Map<string, JWTVerifyGetKey>();
const discoveryCache = new Map<string, { issuer: string; jwksUri: string }>();
const jwksIssuerScopes = new Map<string, Map<string, string[]>>();

function getTenantId(value: string | undefined): string | null {
    const configured = value?.trim();
    if (!configured) return null;

    if (configured.includes("://")) {
        try {
            const authority = new URL(configured);
            if (authority.origin !== "https://login.microsoftonline.com" ||
                authority.username || authority.password || authority.search || authority.hash) {
                return null;
            }
            const match = authority.pathname.match(/^\/([^/]+)(?:\/v2\.0)?\/?$/);
            return match && /^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(match[1]!)
                ? match[1]!.toLowerCase()
                : null;
        } catch {
            return null;
        }
    }

    return /^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(configured) ? configured.toLowerCase() : null;
}

function isJwksUnavailable(error: unknown): boolean {
    if (error instanceof TypeError) return true;
    if (typeof error !== "object" || error === null || !("code" in error)) return false;
    return error.code === "ERR_JOSE_GENERIC" ||
        error.code === "ERR_JWKS_INVALID" ||
        error.code === "ERR_JWKS_TIMEOUT";
}

function getNonEmptyStringClaim(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

function isTenantGuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function issuerScopeMatches(scopedIssuer: string, claimedIssuer: string, tenantId: string): boolean {
    if (scopedIssuer === claimedIssuer) return true;
    const template = scopedIssuer.match(/^(https:\/\/login\.microsoftonline\.com\/)\{tenantid\}(\/v2\.0)$/i);
    return template !== null &&
        isTenantGuid(tenantId) &&
        `${template[1]}${tenantId}${template[2]}` === claimedIssuer;
}

async function resolveDiscovery(
    tenantId: string,
    override?: { issuer: string; jwksUri: string },
): Promise<{ issuer: string; jwksUri: string }> {
    if (override) return override;
    if (isTenantGuid(tenantId)) {
        return {
            issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
            jwksUri: `https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`,
        };
    }

    const authority = `https://login.microsoftonline.com/${tenantId}`;
    const cached = discoveryCache.get(authority);
    if (cached) return cached;

    const configUrl = `${authority}/v2.0/.well-known/openid-configuration`;
    const response = await fetch(configUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new MicrosoftJwksUnavailableError();
    const config = await response.json() as { issuer?: unknown; jwks_uri?: unknown };
    const issuer = getNonEmptyStringClaim(config.issuer);
    const jwksUri = getNonEmptyStringClaim(config.jwks_uri);
    if (!issuer || !jwksUri) throw new MicrosoftJwksUnavailableError();
    try {
        const jwksUrl = new URL(jwksUri);
        if (jwksUrl.protocol !== "https:" || jwksUrl.hostname !== "login.microsoftonline.com") {
            throw new MicrosoftJwksUnavailableError();
        }
    } catch (error) {
        if (error instanceof MicrosoftJwksUnavailableError) throw error;
        throw new MicrosoftJwksUnavailableError();
    }

    const resolved = { issuer, jwksUri };
    discoveryCache.set(authority, resolved);
    return resolved;
}

export const verifyMicrosoftIdToken = async (
    idToken: string,
    options: MicrosoftIdTokenVerifierOptions = {},
): Promise<{
    email: string;
    name?: string;
    exp: number;
    tenantId: string;
    subject: string;
    isHomeTenant: boolean;
}> => {
    const tenantId = getTenantId(options.tenantId ?? process.env.MICROSOFT_TENANT_ID);
    const clientId = (options.clientId ?? process.env.MICROSOFT_CLIENT_ID)?.trim();
    if (!tenantId || !clientId) {
        throw new MicrosoftSsoConfigurationError();
    }

    const multiTenantAuthority = tenantId === "common" || tenantId === "organizations";
    const discovery = await resolveDiscovery(tenantId, options.discovery);
    const issuer = discovery.issuer.includes("{tenantid}")
        ? undefined
        : discovery.issuer;
    const jwksUri = discovery.jwksUri;
    let jwks = options.jwks;
    if (!jwks) {
        jwks = remoteJwks.get(jwksUri);
        if (!jwks) {
            const issuerScopes = new Map<string, string[]>();
            jwksIssuerScopes.set(jwksUri, issuerScopes);
            jwks = createRemoteJWKSet(new URL(jwksUri), {
                [customFetch]: async (url, fetchOptions) => {
                    const response = await fetch(url, fetchOptions);
                    if (!response.ok) {
                        throw new MicrosoftJwksUnavailableError();
                    }
                    const clone = response.clone();
                    const keySet = await clone.json() as {
                        keys?: Array<{ kid?: unknown; issuer?: unknown; issuers?: unknown }>;
                    };
                    for (const key of keySet.keys ?? []) {
                        const kid = getNonEmptyStringClaim(key.kid);
                        if (!kid) continue;
                        const issuerValues = Array.isArray(key.issuers)
                            ? key.issuers
                            : [key.issuer];
                        issuerScopes.set(
                            kid,
                            issuerValues
                                .map(getNonEmptyStringClaim)
                                .filter((value): value is string => value !== undefined),
                        );
                    }
                    return response;
                },
            });
            remoteJwks.set(jwksUri, jwks);
        }
    }

    const resolveKey: JWTVerifyGetKey = async (protectedHeader, token) => {
        try {
            const key = await jwks!(protectedHeader, token);
            if (!options.jwks && typeof protectedHeader.kid === "string") {
                const issuerScopes = jwksIssuerScopes.get(jwksUri);
                const scopedIssuers = issuerScopes?.get(protectedHeader.kid);
                if (scopedIssuers && scopedIssuers.length > 0) {
                    const payloadText = typeof token.payload === "string"
                        ? Buffer.from(token.payload, "base64url").toString("utf8")
                        : new TextDecoder().decode(token.payload);
                    const tokenPayload = JSON.parse(payloadText) as { iss?: unknown; tid?: unknown };
                    const claimedIssuer = getNonEmptyStringClaim(tokenPayload.iss);
                    const claimedTenantId = getNonEmptyStringClaim(tokenPayload.tid)?.toLowerCase();
                    if (!claimedIssuer ||
                        !scopedIssuers.some((scope) =>
                            issuerScopeMatches(scope, claimedIssuer, claimedTenantId ?? "")
                        )) {
                        throw new Error("Microsoft signing key issuer does not match token issuer");
                    }
                } else if (multiTenantAuthority) {
                    throw new Error("Microsoft signing key has no issuer scope");
                }
            }
            return key;
        } catch (error) {
            if (error instanceof MicrosoftJwksUnavailableError) throw error;
            if (isJwksUnavailable(error)) {
                throw new MicrosoftJwksUnavailableError();
            }
            throw error;
        }
    };
    const { payload } = await jwtVerify<MicrosoftTokenPayload>(idToken, resolveKey, {
        algorithms: ["RS256"],
        audience: clientId,
        clockTolerance: 10,
        ...(issuer ? { issuer } : {}),
    });
    if (typeof payload.aud !== "string" || payload.aud !== clientId) {
        throw new Error("Microsoft ID token has an invalid audience");
    }
    const tokenTenantId = getNonEmptyStringClaim(payload.tid)?.toLowerCase();
    if (!tokenTenantId || !isTenantGuid(tokenTenantId)) {
        throw new Error("Microsoft ID token has no valid tenant claim");
    }
    const discoveryTenantId = discovery.issuer.match(
        /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0$/i,
    )?.[1]?.toLowerCase();
    if (!multiTenantAuthority &&
        (isTenantGuid(tenantId) ? tenantId : discoveryTenantId) &&
        tokenTenantId !== (isTenantGuid(tenantId) ? tenantId : discoveryTenantId)) {
        throw new Error("Microsoft ID token has an unexpected tenant");
    }
    const configuredAllowed = (options.allowedTenantIds ??
        (process.env.MICROSOFT_ALLOWED_TENANT_IDS ?? "").split(","))
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
    if (multiTenantAuthority) {
        if (configuredAllowed.length === 0 || !configuredAllowed.includes(tokenTenantId)) {
            throw new MicrosoftSsoConfigurationError();
        }
    } else if (!isTenantGuid(tenantId) &&
        (!discoveryTenantId || !configuredAllowed.includes(tokenTenantId))) {
        throw new MicrosoftSsoConfigurationError();
    }
    const claimedIssuer = getNonEmptyStringClaim(payload.iss);
    if (claimedIssuer !== `https://login.microsoftonline.com/${tokenTenantId}/v2.0`) {
        throw new Error("Microsoft ID token has an invalid tenant issuer");
    }
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
        throw new Error("Microsoft ID token has no valid expiration");
    }

    const email = getNonEmptyStringClaim(payload.email) ??
        getNonEmptyStringClaim(payload.preferred_username);
    if (!email) {
        throw new Error("Microsoft ID token has no email claim");
    }

    const name = getNonEmptyStringClaim(payload.name);
    const subject = getNonEmptyStringClaim(payload.oid);
    if (!subject) {
        throw new Error("Microsoft ID token has no Entra object ID");
    }
    const configuredHomeTenantId = getTenantId(
        options.homeTenantId ?? process.env.MICROSOFT_HOME_TENANT_ID,
    );
    const homeTenantId = multiTenantAuthority
        ? (configuredHomeTenantId && isTenantGuid(configuredHomeTenantId)
            ? configuredHomeTenantId
            : "")
        : (isTenantGuid(tenantId) ? tenantId : discoveryTenantId ?? "");
    return {
        email,
        exp: payload.exp,
        tenantId: tokenTenantId,
        subject,
        isHomeTenant: tokenTenantId === homeTenantId,
        ...(name ? { name } : {}),
    };
}
