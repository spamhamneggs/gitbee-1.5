import express from "express";
import AuthHandler, { createMicrosoftLoginHandler } from "../../handlers/auth/authHandler.js";
import { createLoginRateLimitMiddleware } from "../../middlewares/loginRateLimitMiddleware.js";
import { localSessionMiddleware } from "../../middlewares/localSessionMiddleware.js";
import { AuthMiddleware } from "../../middlewares/authMiddleware.js";
import { sameOriginJsonMiddleware } from "../../middlewares/sameOriginJsonMiddleware.js";
import { verifyMicrosoftIdToken } from "../../utils/auth/auth.js";

type MicrosoftIdTokenVerifier = typeof verifyMicrosoftIdToken;

export function createAuthRoutes(verifyIdToken?: MicrosoftIdTokenVerifier) {
    const authRoutes = express.Router();

    authRoutes.get("/session", (_req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    }, AuthMiddleware(), AuthHandler.session);

    // Every POST here sets or clears the session cookie, so each one first
    // refuses other origins and non-JSON bodies: no login CSRF from a form
    // on another site (docs/auth-session.md).
    const sameOrigin = sameOriginJsonMiddleware;
    authRoutes.post("/session/role", sameOrigin, AuthMiddleware(), AuthHandler.changeSessionRole);
    authRoutes.post("/logout", sameOrigin, AuthHandler.logout);

    authRoutes.post("/login", sameOrigin, verifyIdToken
        ? createMicrosoftLoginHandler(verifyIdToken)
        : AuthHandler.login);
    authRoutes.post("/login-dev", sameOrigin, AuthHandler.loginDevBypass);
    authRoutes.post("/login-local", sameOrigin, createLoginRateLimitMiddleware({}, AuthHandler.loginLocal));
    authRoutes.post("/login-local/role", sameOrigin, localSessionMiddleware, AuthHandler.changeSessionRole);
    authRoutes.post("/change-password", sameOrigin, localSessionMiddleware, createLoginRateLimitMiddleware({
        accountKey: (_req, res) => String(res.locals.localUserId),
    }, AuthHandler.changePassword));

    return authRoutes;
}

export default createAuthRoutes();
