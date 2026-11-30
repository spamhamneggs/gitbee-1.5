import { z } from "zod";
import type { Request, Response } from "express";
import validateSchema from "../../utils/validator/validateSchema.js";
import { sendErrorResponse, sendServiceError, sendSuccessResponse } from "../../utils/response/response.js";
import OutstandingProjectService from "../../services/outstandingProject/outstandingProjectService.js";

export default class OutstandingProjectHandler {
    static async recordDecision(req: Request, res: Response) {
        try {
            const schema = z.object({
                project_id: z.number().int().positive(),
                is_outstanding: z.number().int().min(0).max(1),
                feedback: z.string().max(4000).optional()
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details);
            }

            const claims = res.locals.authPayload as { userId?: unknown } | undefined;
            if (typeof claims?.userId !== "number" || !Number.isSafeInteger(claims.userId) || claims.userId <= 0) {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            sendSuccessResponse(res, await OutstandingProjectService.recordDecision(validationResult.data, claims.userId));
        } catch (error) {
            sendServiceError(res, error, "Insert Failed");
        }
    }
}
