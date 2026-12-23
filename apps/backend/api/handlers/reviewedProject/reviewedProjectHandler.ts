import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import validateSchema from "../../utils/validator/validateSchema.js";
import { sendErrorResponse, sendSuccessResponse } from "../../utils/response/response.js";
import ReviewedProjectService from "../../services/reviewedProject/reviewedProjectService.js";

export default class ReviewedProjectHandler {
    static async recordReview(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                project_id: z.number().int().positive(),
                is_recommended: z.number().int().min(0).max(1),
                feedback: z.string().max(4000).optional()
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details);
            }

            sendSuccessResponse(res, await ReviewedProjectService.recordReview(validationResult.data));
        } catch (error) {
            // The central error handler sends a ServiceError as it is and hides
            // anything unexpected, such as a database error's text.
            next(error);
        }
    }
}
