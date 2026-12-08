import express from "express";
import AuthHandler, { createMicrosoftLoginHandler } from "../../handlers/auth/authHandler.js";
import { createLoginRateLimitMiddleware } from "../../middlewares/loginRateLimitMiddleware.js";
import { localSessionMiddleware } from "../../middlewares/localSessionMiddleware.js";
import { AuthMiddleware } from "../../middlewares/authMiddleware.js";
import { verifyMicrosoftIdToken } from "../../utils/auth/auth.js";

type MicrosoftIdTokenVerifier = typeof verifyMicrosoftIdToken;

export function createAuthRoutes(verifyIdToken?: MicrosoftIdTokenVerifier) {
    const authRoutes = express.Router();

    authRoutes.get("/session", (_req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    }, AuthMiddleware(), AuthHandler.session);
    authRoutes.post("/session/role", AuthMiddleware(), AuthHandler.changeSessionRole);
    authRoutes.post("/logout", AuthHandler.logout);

    authRoutes.post("/login", verifyIdToken
        ? createMicrosoftLoginHandler(verifyIdToken)
        : AuthHandler.login);
    authRoutes.post("/login-dev", AuthHandler.loginDevBypass);
    authRoutes.post("/login-local", createLoginRateLimitMiddleware({}, AuthHandler.loginLocal));
    authRoutes.post("/login-local/role", localSessionMiddleware, AuthHandler.changeSessionRole);
    authRoutes.post("/change-password", localSessionMiddleware, createLoginRateLimitMiddleware({
        accountKey: (_req, res) => String(res.locals.localUserId),
    }, AuthHandler.changePassword));

    return authRoutes;
}

export default createAuthRoutes();
