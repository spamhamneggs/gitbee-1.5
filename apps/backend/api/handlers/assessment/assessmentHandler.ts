import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import validateSchema from "../../utils/validator/validateSchema.js";
import { sendErrorResponse, sendSuccessResponse } from "../../utils/response/response.js";
import AssessmentService from "../../services/assessment/assessmentService.js";

export default class AssessmentHandler {
    static async gradeClass(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                semester_id: z.string(),
                course_id: z.string(),
                class: z.string(),
                lecturer_id: z.string(),
                assessments: z.array(z.object({
                    project_id: z.string(),
                    // The project's version when the page loaded, so a project
                    // resubmitted since then isn't graded unseen.
                    version: z.number().int().positive(),
                    grade: z.number(),
                    // The column is TEXT; the same limit as SCC and HoP feedback.
                    reason: z.string().max(4000).optional()
                }))
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const claims = res.locals.authPayload as { nim?: unknown } | undefined;
            if (typeof claims?.nim !== "string" || claims.nim.trim() === "") {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            if (validationResult.data.lecturer_id !== claims.nim) {
                return sendErrorResponse(res, "Forbidden", 403);
            }

            sendSuccessResponse(
                res,
                await AssessmentService.gradeClass(validationResult.data, claims.nim),
            );
        } catch (error) {
            // The central error handler sends a ServiceError as it is and hides
            // anything unexpected, such as a database error's text.
            next(error);
        }
    }
}
