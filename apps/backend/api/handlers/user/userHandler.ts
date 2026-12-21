import { z } from "zod";
import type { Request, Response } from "express";
import validateSchema from "../../utils/validator/validateSchema.js";
import {
    getErrorMessage,
    sendErrorResponse,
    sendServiceError,
    sendSuccessResponse,
    ServiceError,
} from "../../utils/response/response.js";
import { parseAndValidateCsvBuffer, staffRoles, type CsvUploadType } from "../../utils/csv/csvParser.js";
import { importCsvUsers } from "../../utils/csv/csvUserImport.js";
import UserService from "../../services/user/userService.js";
import ClassRosterService from "../../services/class/classRosterService.js";

const searchQuery = z.object({ search: z.string().optional() });

// The furthest a list can be paged: (page - 1) × pageSize, the rows skipped,
// is at most 2^32 - 1. Prisma's query compiler wraps a larger skip round to the
// first rows, so a page past this gets a 400 whatever the query looks like.
export const MAX_ACCOUNT_LIST_OFFSET = 4_294_967_295;

// Query for the paged account lists. A blank search means no filter.
const accountListShape = {
    search: z.string().trim().max(150).optional().transform((value) => value || undefined),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
};
const offsetWithinLimit = (query: { page: number; pageSize: number }) =>
    (query.page - 1) * query.pageSize <= MAX_ACCOUNT_LIST_OFFSET;
const offsetLimitError = {
    error: `too high: (page - 1) × pageSize must be at most ${MAX_ACCOUNT_LIST_OFFSET}`,
    path: ["page"],
};
const accountListQuery = z.object(accountListShape).refine(offsetWithinLimit, offsetLimitError);
const staffAccountListQuery = z
    .object({ ...accountListShape, roleFilter: z.enum(staffRoles).optional() })
    .refine(offsetWithinLimit, offsetLimitError);

const optionalTrimmed = (max: number) =>
    z
        .string()
        .trim()
        .max(max)
        .optional()
        .transform((value) => (value ? value : undefined));

const booleanFlagField = z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => (value === true || value === "true" ? true : false));

const expectedCountField = z
    .union([
        z.number().int().min(0),
        z.string().regex(/^\d+$/, "must be a non-negative integer").transform(Number),
    ])
    .optional();

// validateSchema formats each issue as "<path> is <message>", so keep messages
// free of repeated field names and always attach a path to refinements.
const batchRemovalSchema = z
    .object({
        import_batch_id: z.string().trim().min(1, "required").max(64),
        confirm: booleanFlagField,
        includeRows: booleanFlagField,
        expectedCount: expectedCountField,
        expectedSnapshotToken: optionalTrimmed(128),
    })
    .refine(
        (data) => !data.confirm || data.expectedCount !== undefined,
        { message: "required when confirm is true", path: ["expectedCount"] }
    )
    .refine(
        (data) => !data.confirm || Boolean(data.expectedSnapshotToken),
        { message: "required when confirm is true", path: ["expectedSnapshotToken"] }
    );

const rosterRemovalSchema = z
    .object({
        semester_id: optionalTrimmed(150),
        import_batch_id: optionalTrimmed(64),
        confirm: booleanFlagField,
        includeRows: booleanFlagField,
        expectedCount: expectedCountField,
        expectedSnapshotToken: optionalTrimmed(128),
    })
    .refine(
        (data) => Boolean(data.semester_id || data.import_batch_id),
        { message: "required (provide semester_id or import_batch_id)", path: ["scope"] }
    )
    .refine(
        (data) => !data.confirm || data.expectedCount !== undefined,
        { message: "required when confirm is true", path: ["expectedCount"] }
    )
    .refine(
        (data) => !data.confirm || Boolean(data.expectedSnapshotToken),
        { message: "required when confirm is true", path: ["expectedSnapshotToken"] }
    );

function removalInput(req: Request): unknown {
    if (req.body && typeof req.body === "object" && Object.keys(req.body).length > 0) {
        return req.body;
    }
    return req.query;
}

/** Admin endpoints under /user/admin: staff accounts, CSV user imports, and CSV class rosters. */
export default class UserHandler {
    static async listUsers(req: Request, res: Response) {
        try {
            const schema = z.object({
                roleFilter: z.string().optional(),
                search: z.string().optional(),
            });

            const validationResult = validateSchema(schema, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message || "Validation Failed");
            }

            sendSuccessResponse(res, await UserService.listUsersByRole(validationResult.data));
        } catch (error) {
            sendServiceError(res, error, "Fetch Failed");
        }
    }

    static async listStudentAccounts(req: Request, res: Response) {
        const validationResult = validateSchema(accountListQuery, req.query);
        if (validationResult.error) {
            return sendErrorResponse(res, validationResult.details);
        }
        try {
            sendSuccessResponse(res, await UserService.listStudentAccounts(validationResult.data));
        } catch {
            sendErrorResponse(res, "Fetch Failed", 500);
        }
    }

    static async listStaffAccounts(req: Request, res: Response) {
        const validationResult = validateSchema(staffAccountListQuery, req.query);
        if (validationResult.error) {
            return sendErrorResponse(res, validationResult.details);
        }
        try {
            sendSuccessResponse(res, await UserService.listStaffAccounts(validationResult.data));
        } catch {
            sendErrorResponse(res, "Fetch Failed", 500);
        }
    }

    static async createUser(req: Request, res: Response) {
        try {
            const schema = z.object({
                lecturer_code: z.string().trim().min(1).max(50),
                email: z.string().trim().email().max(150),
                name: z.string().trim().min(1).max(150),
                role: z.enum(["Lecturer", "Admin", "SCC", "HoP"]),
                password: z.string().min(8).max(1024),
                major_ids: z.array(
                    z.string()
                        .regex(/^\d+$/)
                        .transform(Number)
                        .refine((id) => Number.isSafeInteger(id) && id > 0)
                ).refine((ids) => new Set(ids).size === ids.length, {
                    message: "Major IDs must be unique",
                }).optional(),
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details);
            }

            sendSuccessResponse(res, await UserService.createUser(validationResult.data));
        } catch (error) {
            if (error instanceof ServiceError) {
                return sendErrorResponse(res, error.message, error.status);
            }
            sendErrorResponse(res, "Insert Failed", 500);
        }
    }

    static async setPassword(req: Request, res: Response) {
        try {
            const schema = z.object({
                id: z.number().int().positive(),
                password: z.string().min(8).max(1024),
            });
            const valid = schema.safeParse(req.body);
            if (!valid.success) {
                return sendErrorResponse(res, valid.error.issues[0]?.message ?? "Invalid request body", 400);
            }

            return sendSuccessResponse(res, await UserService.setPassword(valid.data.id, valid.data.password));
        } catch (error) {
            sendServiceError(res, error, "Password update failed");
        }
    }

    static async updateRole(req: Request, res: Response) {
        try {
            const schema = z.object({
                id: z.string(),
                role: z.string(),
                major_ids: z.array(z.string()).optional(),
            });

            const validationResult = validateSchema(schema, req.body);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details);
            }

            sendSuccessResponse(res, await UserService.updateRole(validationResult.data));
        } catch (error) {
            sendServiceError(res, error, "Update Failed");
        }
    }

    static async importStudentsCsv(req: Request, res: Response) {
        return UserHandler.importUsersCsv(req, res, "student");
    }

    static async importStaffCsv(req: Request, res: Response) {
        return UserHandler.importUsersCsv(req, res, "staff");
    }

    private static async importUsersCsv(req: Request, res: Response, uploadType: CsvUploadType) {
        const file = req.file;
        if (!file) {
            return sendErrorResponse(res, "No file uploaded", 400);
        }

        let validation;
        try {
            validation = await parseAndValidateCsvBuffer(file.buffer, uploadType);
        } catch (error) {
            return sendErrorResponse(res, getErrorMessage(error, "Failed to parse CSV file."), 400);
        }
        if (validation.totalRows === 0) {
            return sendErrorResponse(res, "CSV file has no data rows.", 400);
        }

        try {
            return sendSuccessResponse(res, await importCsvUsers(validation));
        } catch (error) {
            return sendErrorResponse(res, getErrorMessage(error, "Failed to import CSV file."), 500);
        }
    }

    static async listUserImportBatches(_req: Request, res: Response) {
        try {
            const authUserId = res.locals.currentUserId ?? res.locals.authPayload?.user_id;
            const excludeUserId = typeof authUserId === "number" ? authUserId : undefined;
            sendSuccessResponse(res, await UserService.listUserImportBatches(excludeUserId));
        } catch (error) {
            sendServiceError(res, error, "Fetch Failed");
        }
    }

    static async deleteImportedUsers(req: Request, res: Response) {
        try {
            const validationResult = validateSchema(batchRemovalSchema, removalInput(req));
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details, 400);
            }
            const authUserId = res.locals.currentUserId ?? res.locals.authPayload?.user_id;
            const excludeUserId = typeof authUserId === "number" ? authUserId : undefined;
            sendSuccessResponse(
                res,
                await UserService.deleteUsersByBatch({
                    ...validationResult.data,
                    excludeUserId,
                })
            );
        } catch (error) {
            sendServiceError(res, error, "Remove Failed");
        }
    }

    static async listClassTransactions(req: Request, res: Response) {
        try {
            const validationResult = validateSchema(searchQuery, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            sendSuccessResponse(res, await ClassRosterService.listClassTransactions(validationResult.data.search));
        } catch (error) {
            sendServiceError(res, error, "Fetch Failed");
        }
    }

    static async importClassTransactionsCsv(req: Request, res: Response) {
        try {
            if (!req.file) {
                return sendErrorResponse(res, "No file uploaded", 400);
            }
            sendSuccessResponse(res, await ClassRosterService.importClassTransactionsFromCsv(req.file.buffer));
        } catch (error) {
            sendServiceError(res, error, "Failed to import CSV file.");
        }
    }

    static async deleteClassTransactions(req: Request, res: Response) {
        try {
            const validationResult = validateSchema(rosterRemovalSchema, removalInput(req));
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details, 400);
            }
            const {
                semester_id,
                import_batch_id,
                confirm,
                includeRows,
                expectedCount,
                expectedSnapshotToken,
            } = validationResult.data;
            sendSuccessResponse(
                res,
                await ClassRosterService.deleteClassTransactions({
                    scope: { semester_id, import_batch_id },
                    confirm,
                    includeRows,
                    expectedCount,
                    expectedSnapshotToken,
                })
            );
        } catch (error) {
            sendServiceError(res, error, "Remove Failed");
        }
    }

    static async listStudentEnrolments(req: Request, res: Response) {
        try {
            const validationResult = validateSchema(searchQuery, req.query);
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.message);
            }

            sendSuccessResponse(res, await ClassRosterService.listStudentEnrolments(validationResult.data.search));
        } catch (error) {
            sendServiceError(res, error, "Fetch Failed");
        }
    }

    static async listStudentEnrolmentScopes(_req: Request, res: Response) {
        try {
            sendSuccessResponse(res, await ClassRosterService.listStudentEnrolmentScopes());
        } catch (error) {
            sendServiceError(res, error, "Fetch Failed");
        }
    }

    static async importStudentEnrolmentsCsv(req: Request, res: Response) {
        try {
            if (!req.file) {
                return sendErrorResponse(res, "No file uploaded", 400);
            }
            sendSuccessResponse(res, await ClassRosterService.importStudentEnrolmentsFromCsv(req.file.buffer));
        } catch (error) {
            sendServiceError(res, error, "Failed to import CSV file.");
        }
    }

    static async deleteStudentEnrolments(req: Request, res: Response) {
        try {
            const validationResult = validateSchema(rosterRemovalSchema, removalInput(req));
            if (validationResult.error) {
                return sendErrorResponse(res, validationResult.details, 400);
            }
            const {
                semester_id,
                import_batch_id,
                confirm,
                includeRows,
                expectedCount,
                expectedSnapshotToken,
            } = validationResult.data;
            sendSuccessResponse(
                res,
                await ClassRosterService.deleteStudentEnrolments({
                    scope: { semester_id, import_batch_id },
                    confirm,
                    includeRows,
                    expectedCount,
                    expectedSnapshotToken,
                })
            );
        } catch (error) {
            sendServiceError(res, error, "Remove Failed");
        }
    }
}
