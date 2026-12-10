import type { Request, RequestHandler } from "express";
import { sendErrorResponse } from "../utils/response/response.js";

// WEB_URL as an origin, read per request because api/index.ts loads .env
// after the routes are imported. A value that isn't an absolute URL trusts
// no origin: "localhost:8000" parses with the origin "null", which sandboxed
// frames send.
function trustedOrigin() {
    try {
        const origin = new URL(process.env.WEB_URL ?? "").origin;
        return origin === "null" ? undefined : origin;
    } catch {
        return undefined;
    }
}

/** True when the request has an Origin header that isn't WEB_URL. */
export const hasUntrustedOrigin = (req: Request) =>
    req.headers.origin !== undefined && req.headers.origin !== trustedOrigin();

/**
 * Refuses a request whose Origin header isn't WEB_URL (403). Browsers send
 * Origin with every POST, form posts included, so a page on another origin
 * can't make a signed-in browser submit a form here, not even a page on
 * another subdomain of the same site, which gets the SameSite=Lax cookie sent.
 * Requests with no Origin (non-browser clients) pass.
 */
export const trustedOriginMiddleware: RequestHandler = (req, res, next) => {
    if (hasUntrustedOrigin(req)) {
        return sendErrorResponse(res, "Cross-origin request refused", 403);
    }
    next();
};
