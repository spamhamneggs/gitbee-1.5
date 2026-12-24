import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import { pageQuery } from "../../utils/paging/paging.js";
import { sendErrorResponse, sendSuccessResponse } from "../../utils/response/response.js";
import validateSchema from "../../utils/validator/validateSchema.js";
import ProjectService from "../../services/project/projectService.js";
import ProjectDashboardService, { adminLists, reviewerLists } from "../../services/project/projectDashboardService.js";
import { CLASS_REF_MAX } from "../../services/student/studentService.js";

const classQuery = {
    semester_id: z.string(),
    course_id: z.string(),
    class: z.string()
};

const positiveIntegerQuery = z.string()
    .regex(/^\d+$/, "Expected a positive integer")
    .refine((value) => Number.isSafeInteger(Number(value)) && Number(value) > 0, "Expected a positive safe integer");
const optionalPositiveIntegerQuery = z.preprocess(
    (value: unknown) => value === "" ? undefined : value,
    positiveIntegerQuery.optional()
);
const binaryQuery = z.enum(["0", "1"]);
// Each project comes with its images and its PDF, so a page of them stays short.
const projectPageQuery = pageQuery({ size: 20, max: 50 });

export default class ProjectHandler {
    static async submitProject(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                lecturer_id: z.string(),
                student_leader_id: z.string(),
                title: z.string(),
                // The limits match project_detail's columns, so a longer value is a
                // 400 here instead of a database error.
                semester_id: z.string().max(CLASS_REF_MAX.semester_id),
                course_id: z.string().max(CLASS_REF_MAX.course_id),
                class: z.string().max(CLASS_REF_MAX.class),
                github_link: z.string(),
                project_link: z.string(),
                documentation: z.string(),
                video_link: z.string(),
                thumbnail: z.string(),
                description: z.string(),
                // No status_id, is_disable or group_members: the server sets the
                // state and takes the members from the reserved group, and Zod
                // drops them if a client still sends them.
                category_id: z.number(),
                major_id: z.number(),
                gallery: z.array(z.string()),
                technology_ids: z.array(z.number()).refine(
                    (ids) => new Set(ids).size === ids.length,
                    "Duplicate technology IDs are not allowed"
                ),
                group: z.number()
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details);
            }

            const requester = res.locals.authPayload as { nim?: unknown } | undefined;
            sendSuccessResponse(res, await ProjectService.submitProject(validationResult.data, requester?.nim));
        } catch (error) {
            next(error);
        }
    }

    static async listExploreProjects(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                search: z.string().optional(),
                categoryFilter: optionalPositiveIntegerQuery,
                majorFilter: optionalPositiveIntegerQuery,
                technologyFilter: optionalPositiveIntegerQuery,
                semester_id: z.string().optional()
            }).and(projectPageQuery);

            const validationResult = validateSchema(schema, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            sendSuccessResponse(res, await ProjectService.listExploreProjects(validationResult.data));
        } catch (error) {
            next(error);
        }
    }

    static async getProject(req: Request, res: Response, next: NextFunction) {
        try {
            const validationResult = validateSchema(z.object({ id: positiveIntegerQuery }), req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            sendSuccessResponse(res, await ProjectService.getProjectDetail(Number(validationResult.data.id)));
        } catch (error) {
            next(error);
        }
    }

    static async getAdminProject(req: Request, res: Response, next: NextFunction) {
        try {
            const validationResult = validateSchema(z.object({ id: positiveIntegerQuery }), req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            sendSuccessResponse(res, await ProjectService.getAdminProjectDetail(Number(validationResult.data.id)));
        } catch (error) {
            next(error);
        }
    }

    static async setProjectVisibility(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                project_id: z.number().int().positive(),
                is_disable: z.number().int().min(0).max(1)
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details);
            }

            const { project_id, is_disable } = validationResult.data;
            sendSuccessResponse(res, await ProjectService.setProjectVisibility(project_id, is_disable));
        } catch (error) {
            next(error);
        }
    }

    static async listLecturerClassProjects(req: Request, res: Response, next: NextFunction) {
        try {
            const validationResult = validateSchema(z.object(classQuery), req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const claims = res.locals.authPayload as { nim?: unknown } | undefined;
            if (typeof claims?.nim !== "string" || claims.nim.trim() === "") {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            sendSuccessResponse(res, await ProjectService.listLecturerClassProjects(validationResult.data, claims.nim));
        } catch (error) {
            next(error);
        }
    }

    static async listLecturerGradedProjects(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                semester_id: z.string().optional(),
                lecturer_id: z.string(),
                search: z.string().optional()
            }).and(projectPageQuery);

            const validationResult = validateSchema(schema, req.query);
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
            sendSuccessResponse(res, await ProjectService.listLecturerGradedProjects({
                ...validationResult.data,
                lecturer_id: claims.nim,
            }));
        } catch (error) {
            next(error);
        }
    }

    static async listStudentClassProjects(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({ ...classQuery, student_id: z.string() });

            const validationResult = validateSchema(schema, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const claims = res.locals.authPayload as { nim?: unknown } | undefined;
            if (typeof claims?.nim !== "string" || claims.nim.trim() === "") {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            if (validationResult.data.student_id !== claims.nim) {
                return sendErrorResponse(res, "Forbidden", 403);
            }
            sendSuccessResponse(res, await ProjectService.listStudentClassProjects({
                ...validationResult.data,
                student_id: claims.nim,
            }));
        } catch (error) {
            next(error);
        }
    }

    static async listStudentProjects(req: Request, res: Response, next: NextFunction) {
        try {
            const validationResult = validateSchema(z.object({ student_id: z.string() }), req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const claims = res.locals.authPayload as { nim?: unknown } | undefined;
            if (typeof claims?.nim !== "string" || claims.nim.trim() === "") {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            if (validationResult.data.student_id !== claims.nim) {
                return sendErrorResponse(res, "Forbidden", 403);
            }
            sendSuccessResponse(res, await ProjectService.listStudentProjects(claims.nim));
        } catch (error) {
            next(error);
        }
    }

    static async getAdminDashboard(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                list: z.enum(adminLists).default("submitted"),
                search: z.string().optional(),
                majorFilter: optionalPositiveIntegerQuery,
                categoryFilter: optionalPositiveIntegerQuery,
                semester_id: z.string().optional()
            }).and(projectPageQuery);

            const validationResult = validateSchema(schema, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            sendSuccessResponse(res, await ProjectDashboardService.getAdminDashboard(validationResult.data));
        } catch (error) {
            next(error);
        }
    }

    static async getHopDashboard(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                list: z.enum(reviewerLists).default("not reviewed"),
                major_id: positiveIntegerQuery,
                semester_id: z.string(),
                is_outstanding: binaryQuery.optional(),
                search: z.string().optional()
            }).and(projectPageQuery);

            const validationResult = validateSchema(schema, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            const userId = res.locals.authUser?.id as unknown;
            if (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId <= 0) {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            sendSuccessResponse(res, await ProjectDashboardService.getHopDashboard(validationResult.data, userId));
        } catch (error) {
            next(error);
        }
    }

    static async getHopMajors(_req: Request, res: Response, next: NextFunction) {
        try {
            const userId = res.locals.authUser?.id as unknown;
            if (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId <= 0) {
                return sendErrorResponse(res, "Unauthorized", 401);
            }
            sendSuccessResponse(res, await ProjectDashboardService.getHopMajors(userId));
        } catch (error) {
            next(error);
        }
    }

    static async getSccDashboard(req: Request, res: Response, next: NextFunction) {
        try {
            const schema = z.object({
                list: z.enum(reviewerLists).default("not reviewed"),
                major_id: optionalPositiveIntegerQuery,
                semester_id: z.string(),
                is_recommended: binaryQuery.optional(),
                search: z.string().optional()
            }).and(projectPageQuery);

            const validationResult = validateSchema(schema, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            sendSuccessResponse(res, await ProjectDashboardService.getSccDashboard(validationResult.data));
        } catch (error) {
            next(error);
        }
    }
}
