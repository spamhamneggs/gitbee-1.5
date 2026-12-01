import type { Request, Response, NextFunction } from "express";
import { isUnprovisionedSsoStudent, resolveCurrentSession } from "../utils/auth/currentSession.js";
import { getVerifiedAuthClaims, rejectSession } from "../utils/auth/auth.js";

export const AuthMiddleware = () => {
  return async (req: Request, res: Response, next: NextFunction) => {
    const claims = getVerifiedAuthClaims(req);
    if (!claims) {
      return rejectSession(req, res);
    }

    try {
      const currentSession = await resolveCurrentSession(claims);
      if (currentSession.status === "invalid" ||
          (currentSession.status === "untracked" && !isUnprovisionedSsoStudent(claims))) {
        return rejectSession(req, res);
      }
      res.locals.authPayload = claims;
      res.locals.authSession = currentSession;
      res.locals.authUser = currentSession.status === "current" ? currentSession.user : undefined;
      next();
    } catch (error) {
      next(error);
    }
  };
}
