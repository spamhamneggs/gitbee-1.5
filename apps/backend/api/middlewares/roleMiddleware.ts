import type { Request, Response, NextFunction } from "express";
import { getLocalRoles, getVerifiedAuthClaims } from "../utils/auth/auth.js";
import { resolveCurrentSession } from "../utils/auth/currentSession.js";
import { sendErrorResponse } from "../utils/response/response.js";

export const RoleMiddleware = (requiredRole: string | readonly string[]) => {
  const requiredRoles = typeof requiredRole === "string" ? [requiredRole] : requiredRole;
  return async (req: Request, res: Response, next: NextFunction) => {
    const cachedSession = res.locals.authSession;
    const claims = cachedSession ? res.locals.authPayload : getVerifiedAuthClaims(req);
    if (!claims) return sendErrorResponse(res, "Unauthorized", 401);

    try {
      const currentSession = cachedSession ?? await resolveCurrentSession(claims);
      if (currentSession.status !== "current") {
        return sendErrorResponse(res, "Unauthorized", 401);
      }

      const assignedRoles = getLocalRoles(currentSession.user);
      if (!requiredRoles.some((role) => assignedRoles.includes(role))) {
        return sendErrorResponse(res, "Forbidden", 403);
      }

      res.locals.authPayload = claims;
      res.locals.authSession = currentSession;
      res.locals.authUser = currentSession.user;
      next();
    } catch (error) {
      next(error);
    }
  };
};
