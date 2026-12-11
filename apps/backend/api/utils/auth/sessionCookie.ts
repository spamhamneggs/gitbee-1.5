import type { CookieOptions, Response } from "express";

/**
 * The session cookie's name. The frontend gets the same value as
 * NEXT_PUBLIC_COOKIE_NAME (`pnpm env:sync`), so one name is used end to end.
 */
export const sessionCookieName = () => process.env.COOKIE_NAME || "gitbee_token";

// Browsers drop a __Host- or __Secure- cookie that isn't Secure, which would
// make every login fail without an error.
const needsSecure = (name: string) => /^__(host|secure)-/i.test(name);

// The characters Express accepts in a cookie name (RFC 6265 token).
const validCookieName = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** Called at startup, so a bad COOKIE_NAME stops the server instead of failing every login. */
export function checkSessionCookieConfig() {
    const name = sessionCookieName();
    if (!validCookieName.test(name)) {
        throw new Error(`COOKIE_NAME "${name}" isn't a valid cookie name: use letters, digits and - _ . only`);
    }
}

/**
 * How the session cookie is set and cleared (GB-04): page scripts can't read
 * it (httpOnly), it's sent only over HTTPS (secure), and not with requests
 * from other sites (sameSite). Browsers already accept secure cookies from
 * http://localhost; COOKIE_SECURE=false drops the HTTPS requirement for other
 * plain-HTTP development setups, and is ignored in production and for
 * __Host-/__Secure- names.
 */
export const sessionCookieOptions = (): CookieOptions => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" ||
        needsSecure(sessionCookieName()) ||
        process.env.COOKIE_SECURE?.trim().toLowerCase() !== "false",
    sameSite: "lax",
    path: "/",
});

// Responses that set or clear the session must never be stored by a cache.
export function setSessionCookie(res: Response, session: { token: string; expires: Date }) {
    res.set("Cache-Control", "no-store");
    res.cookie(sessionCookieName(), session.token, { ...sessionCookieOptions(), expires: session.expires });
}

/** Expires the session cookie; the attributes match the ones it was set with. */
export function clearSessionCookie(res: Response) {
    res.set("Cache-Control", "no-store");
    res.clearCookie(sessionCookieName(), sessionCookieOptions());
}
