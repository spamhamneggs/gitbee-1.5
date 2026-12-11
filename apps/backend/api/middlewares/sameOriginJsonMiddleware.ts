import type { Request, RequestHandler } from "express";
import { sendErrorResponse } from "../utils/response/response.js";
import { hasUntrustedOrigin } from "./trustedOriginMiddleware.js";

const isJson = (contentType: string) =>
    contentType.split(";", 1)[0]!.trim().toLowerCase() === "application/json";

// fetch() sends Content-Length: 0 for a POST with no body.
const hasBody = (req: Request) =>
    req.headers["transfer-encoding"] !== undefined ||
    (req.headers["content-length"] !== undefined && Number(req.headers["content-length"]) !== 0);

/**
 * Login CSRF guard for the routes that set or clear the session cookie.
 *
 * A page on another site can make the browser submit an HTML form to these
 * routes as a top-level navigation, and the browser keeps the cookie the
 * response sets, SameSite=Lax or not: the victim ends up signed in to the
 * attacker's account, or signed out. A form can only send a urlencoded,
 * multipart or text/plain body, always with a Content-Type, while fetch can
 * send JSON to another origin only after a CORS preflight, which only WEB_URL
 * passes. So:
 *
 * - a request with an Origin header must come from WEB_URL (403);
 * - a request must send Content-Type: application/json, or neither a
 *   Content-Type nor a body (415). An empty form still sends its Content-Type.
 *
 * The frontend's logout and dev login send neither. Requests with no Origin
 * (non-browser clients, which can't plant a cookie in a browser) skip the
 * first check.
 */
export const sameOriginJsonMiddleware: RequestHandler = (req, res, next) => {
    if (hasUntrustedOrigin(req)) {
        return sendErrorResponse(res, "Cross-origin request refused", 403);
    }
    const contentType = req.headers["content-type"];
    if (contentType === undefined ? hasBody(req) : !isJson(contentType)) {
        return sendErrorResponse(res, "Content-Type must be application/json", 415);
    }
    next();
};
