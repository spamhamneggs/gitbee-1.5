import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import validateSchema from "../../utils/validator/validateSchema.js";
import { sendErrorResponse, sendSuccessResponse } from "../../utils/response/response.js";
import OutstandingProjectService from "../../services/outstandingProject/outstandingProjectService.js";

export default class OutstandingProjectHandler {
    static async recordDecision(req: Request, res: Response, next: NextFunction) {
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

            const userId = res.locals.authUser?.id as unknown;
            if (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId <= 0) {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            sendSuccessResponse(res, await OutstandingProjectService.recordDecision(validationResult.data, userId));
        } catch (error) {
            // The central error handler sends a ServiceError as it is and hides
            // anything unexpected, such as a database error's text.
            next(error);
        }
    }
}
