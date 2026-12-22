import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import validateSchema from "../../utils/validator/validateSchema.js";
import { sendErrorResponse, sendSuccessResponse } from "../../utils/response/response.js";
import GroupService from "../../services/group/groupService.js";
import { CLASS_REF_MAX } from "../../services/student/studentService.js";

const classQuery = {
    semester_id: z.string(),
    course_id: z.string(),
    class: z.string()
};

export default class GroupHandler {
    static async createGroup(req: Request, res: Response, next: NextFunction) {
        try {
            // The limits match temporary_group's and class_group_counter's
            // columns, so a longer value is a 400 here instead of a database error.
            const schema = z.object({
                semester_id: z.string().max(CLASS_REF_MAX.semester_id),
                course_id: z.string().max(CLASS_REF_MAX.course_id),
                class: z.string().max(CLASS_REF_MAX.class),
                student_ids: z.array(z.string()).or(z.string()),
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const claims = res.locals.authPayload as { nim?: unknown } | undefined;
            if (typeof claims?.nim !== "string" || claims.nim.trim() === "") {
                return sendErrorResponse(res, "Unauthorized", 401);
            }

            const { student_ids, ...classRef } = validationResult.data;
            const studentIds = Array.isArray(student_ids) ? student_ids : [student_ids];
            sendSuccessResponse(res, await GroupService.createGroup(classRef, studentIds, claims.nim));
        } catch (error) {
            next(error);
        }
    }

    static async getStudentGroup(req: Request, res: Response, next: NextFunction) {
        try {
            const validationResult = validateSchema(z.object({ ...classQuery, student_id: z.string() }), req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const { student_id, ...classRef } = validationResult.data;
            const claims = res.locals.authPayload as { nim?: unknown } | undefined;
            if (typeof claims?.nim !== "string" || claims.nim.trim() === "") {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            if (student_id !== claims.nim) {
                return sendErrorResponse(res, "Forbidden", 403);
            }
            sendSuccessResponse(res, await GroupService.getStudentGroup(classRef, student_id));
        } catch (error) {
            next(error);
        }
    }

    static async deleteGroup(req: Request, res: Response, next: NextFunction) {
        try {
            const validationResult = validateSchema(
                z.object({ ...classQuery, group: z.number().int().positive() }),
                req.body,
            );
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const { group, ...classRef } = validationResult.data;
            const claims = res.locals.authPayload as { role?: unknown; nim?: unknown } | undefined;
            const roles = Array.isArray(claims?.role) ? claims.role : [];
            const nim = typeof claims?.nim === "string" && claims.nim.trim() !== "" ? claims.nim : undefined;
            if (!nim) {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            const studentId = roles.includes("Lecturer") ? undefined : nim;
            const lecturerId = roles.includes("Lecturer") ? nim : undefined;
            sendSuccessResponse(res, await GroupService.deleteGroup(classRef, group, studentId, lecturerId));
        } catch (error) {
            next(error);
        }
    }
}
