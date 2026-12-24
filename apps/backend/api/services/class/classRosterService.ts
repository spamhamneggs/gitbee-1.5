import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../prisma/client.js";
import { Prisma } from "../../prisma/generated/prisma/client.js";
import { parseCsvBufferWithSchema } from "../../utils/csv/csvParser.js";
import {
    prismaUserStore,
    type CsvImportError,
    type CsvImportReport,
} from "../../utils/csv/csvUserImport.js";
import { rowsOf, type PageRequest } from "../../utils/paging/paging.js";
import { getErrorMessage, ServiceError } from "../../utils/response/response.js";
import {
    computeRemovalSnapshotToken,
    deleteByIdChunks,
} from "../../utils/removal/snapshotToken.js";
import { semesterNameFromTermCode } from "../../utils/semester/termCode.js";
import SemesterService, { type SemesterResult } from "../semester/semesterService.js";

interface BluejackSemester {
    Description: string;
    SemesterID: string;
}

export interface RosterRemovalScope {
    semester_id?: string | undefined;
    import_batch_id?: string | undefined;
}

export interface ScopedRemovalResult {
    confirmed: boolean;
    matchingCount: number;
    snapshotToken?: string;
    deletedCount?: number;
    rows?: Record<string, unknown>[];
    scope: RosterRemovalScope;
}

const MAX_REASON_LENGTH = 200;
const EXISTING_QUERY_CHUNK_SIZE = 250;

const requiredText = (max: number) =>
    z
        .string()
        .min(1, "is required")
        .max(max, `must be at most ${max} characters`);

const termCodeField = z
    .string()
    .min(1, "is required")
    .refine(
        (value) => semesterNameFromTermCode(value) !== "",
        "must be a valid BINUS term code (e.g. 2610 or 2620)"
    );

export const classTransactionCsvRowSchema = z.object({
    term_code: termCodeField,
    lecturer_code: requiredText(50),
    lecturer_name: requiredText(150),
    course_code: requiredText(50),
    course_name: requiredText(100),
    class: requiredText(50),
    location: requiredText(50),
});

export const studentRosterCsvRowSchema = z.object({
    student_id: requiredText(50),
    student_name: requiredText(150),
    term_code: termCodeField,
    course_code: requiredText(50),
    class: requiredText(50).refine(
        (value) => value.startsWith("L"),
        'must be a lab class starting with "L"'
    ),
});

const removalSnapshot = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead };

/**
 * A 503 for a semester list that couldn't be loaded. `errors` is the raw
 * response body, which can be a proxy's whole HTML error page, so Bluejack's
 * reason is added only when it's a short, one-line JSON `message`.
 */
function bluejackUnavailable(lookup: SemesterResult) {
    const body = lookup.errors;
    const message = typeof body === "object" && body !== null ? (body as { message?: unknown }).message : undefined;
    const reason = typeof message === "string" ? message.trim() : "";
    const showReason = reason !== "" && reason.length <= MAX_REASON_LENGTH && !/[\r\n]/.test(reason);
    return new ServiceError(
        `Couldn't load the semester list from Bluejack${showReason ? ` (${reason})` : ""}. Please try again in a few minutes.`,
        503,
    );
}

/**
 * Resolves every distinct valid term code in a CSV against Bluejack's semester
 * list in at most one cached lookup plus one fresh retry if any term wasn't in
 * the cached list. If a fresh refresh fails when cached matches already exist
 * for other rows in the file, keeps those cached matches and marks
 * `refreshFailed` so only the unverified term codes are reported per line.
 * Throws 503 when no usable semester list is available (or when none of the
 * file's term codes matched the cache and the refresh failed).
 */
async function resolveSemestersByTermCode(termCodes: string[]): Promise<{
    semesterByTermCode: Map<string, string>;
    refreshFailed: boolean;
}> {
    const distinct = [...new Set(termCodes)];
    if (distinct.length === 0) {
        return { semesterByTermCode: new Map(), refreshFailed: false };
    }

    const descriptionByCode = new Map(
        distinct.map((code) => [code, semesterNameFromTermCode(code)])
    );
    const mapFrom = (lookup: SemesterResult) => {
        const result = new Map<string, string>();
        if (!lookup.usable || !Array.isArray(lookup.data)) {
            return result;
        }
        const byDescription = new Map(
            (lookup.data as BluejackSemester[]).map((candidate) => [
                candidate.Description,
                candidate.SemesterID,
            ])
        );
        for (const [code, description] of descriptionByCode) {
            const semesterId = byDescription.get(description);
            if (semesterId) {
                result.set(code, semesterId);
            }
        }
        return result;
    };

    const initialLookup = await SemesterService.getAllSemesterData();
    if (!initialLookup.usable) {
        throw bluejackUnavailable(initialLookup);
    }

    let resolved = mapFrom(initialLookup);
    let refreshFailed = false;
    // The semester list is cached for an hour, so if any term code wasn't in
    // the cached list, refresh once before marking those rows unresolved.
    if (resolved.size < distinct.length && initialLookup.fromCache) {
        const freshLookup = await SemesterService.getAllSemesterData({ fresh: true });
        if (freshLookup.usable) {
            resolved = mapFrom(freshLookup);
        } else if (resolved.size === 0) {
            throw bluejackUnavailable(freshLookup);
        } else {
            refreshFailed = true;
        }
    }
    return { semesterByTermCode: resolved, refreshFailed };
}

const collationPartKey = (keys: Map<string, string>, value: string) =>
    keys.get(value) ?? value.trim().toLowerCase();

const classTransactionKey = (
    keys: Map<string, string>,
    row: {
        semester_id: string;
        lecturer_code: string;
        course_code: string;
        class: string;
    }
) =>
    [row.semester_id, row.lecturer_code, row.course_code, row.class]
        .map((part) => collationPartKey(keys, part))
        .join("\0");

const studentEnrolmentKey = (
    keys: Map<string, string>,
    row: {
        semester_id: string;
        student_id: string;
        course_code: string;
        class: string;
    }
) =>
    [row.semester_id, row.student_id, row.course_code, row.class]
        .map((part) => collationPartKey(keys, part))
        .join("\0");

function buildScopedWhere(scope: RosterRemovalScope) {
    return {
        ...(scope.semester_id ? { semester_id: scope.semester_id } : {}),
        ...(scope.import_batch_id ? { import_batch_id: scope.import_batch_id } : {}),
    };
}

function buildScopeSummary(scope: RosterRemovalScope): RosterRemovalScope {
    const summary: RosterRemovalScope = {};
    if (scope.semester_id) summary.semester_id = scope.semester_id;
    if (scope.import_batch_id) summary.import_batch_id = scope.import_batch_id;
    return summary;
}

/** The semesters and import batches in a roster: what a removal can be limited to. */
export interface RosterScopeChoices {
    semesterIds: string[];
    importBatchIds: string[];
}

const scopeChoices = (
    semesters: { semester_id: string }[],
    batches: { import_batch_id: string | null }[]
): RosterScopeChoices => ({
    semesterIds: semesters.map((row) => row.semester_id).filter(Boolean),
    importBatchIds: batches.map((row) => row.import_batch_id).filter((id): id is string => Boolean(id)),
});

/**
 * The class lists an admin imports from CSV exports: class transactions (which
 * lecturer teaches which class) and student lab enrolments.
 */
export default class ClassRosterService {
    /** One page of the class transactions, newest first, so a fresh import is on page 1. */
    static async listClassTransactions({ search, page, pageSize }: { search?: string | undefined } & PageRequest) {
        const where = {
            ...(search && {
                OR: [
                    { lecturer_code: { contains: search } },
                    { lecturer_name: { contains: search } },
                    { course_code: { contains: search } },
                    { course_name: { contains: search } },
                    { class: { contains: search } },
                    { semester_id: { contains: search } },
                    { import_batch_id: { contains: search } },
                ],
            }),
        };
        const [total, items] = await Promise.all([
            prisma.classTransaction.count({ where }),
            prisma.classTransaction.findMany({ where, orderBy: { id: "desc" }, ...rowsOf({ page, pageSize }) }),
        ]);
        return { items, total, page, pageSize };
    }

    static async listClassTransactionScopes() {
        return scopeChoices(...await Promise.all([
            prisma.classTransaction.groupBy({ by: ["semester_id"], orderBy: { semester_id: "asc" } }),
            prisma.classTransaction.groupBy({ by: ["import_batch_id"], orderBy: { import_batch_id: "asc" } }),
        ]));
    }

    /**
     * Imports class transactions from a CSV buffer. Resolves the semester from
     * each row's `term_code`, reports invalid/unknown/duplicate rows by line
     * number instead of silently dropping them, and stamps an `import_batch_id`
     * on every inserted row.
     */
    static async importClassTransactionsFromCsv(buffer: Buffer): Promise<CsvImportReport> {
        let validation;
        try {
            validation = await parseCsvBufferWithSchema(
                buffer,
                classTransactionCsvRowSchema,
                "lecturer_code"
            );
        } catch (error) {
            throw new ServiceError(getErrorMessage(error, "Failed to parse CSV file."), 400);
        }
        if (validation.totalRows === 0) {
            throw new ServiceError("CSV file has no data rows.", 400);
        }

        const importBatchId = randomUUID();
        const errors: CsvImportError[] = validation.failedRows.map((row) => ({
            line: row.row_number,
            errors: [row.error],
        }));
        let failedCount = validation.failedRows.length;
        let skippedCount = 0;
        let createdCount = 0;

        const report = (): CsvImportReport => ({
            totalParsed: validation.totalRows,
            createdCount,
            skippedCount,
            failedCount,
            importBatchId: createdCount > 0 ? importBatchId : null,
            errors: [...errors].sort((left, right) => left.line - right.line),
        });

        const { semesterByTermCode, refreshFailed } = await resolveSemestersByTermCode(
            validation.validRows.map((row) => row.data.term_code)
        );

        const resolvedRows: {
            line: number;
            row: {
                semester_id: string;
                lecturer_code: string;
                lecturer_name: string;
                course_code: string;
                course_name: string;
                class: string;
                location: string;
                import_batch_id: string;
            };
        }[] = [];

        for (const validRow of validation.validRows) {
            const semesterId = semesterByTermCode.get(validRow.data.term_code);
            if (!semesterId) {
                failedCount += 1;
                errors.push({
                    line: validRow.row_number,
                    errors: [
                        refreshFailed
                            ? `term_code: could not verify semester "${validRow.data.term_code}" (Bluejack unavailable)`
                            : `term_code: unknown semester "${validRow.data.term_code}"`,
                    ],
                });
                continue;
            }
            resolvedRows.push({
                line: validRow.row_number,
                row: {
                    semester_id: semesterId,
                    lecturer_code: validRow.data.lecturer_code,
                    lecturer_name: validRow.data.lecturer_name,
                    course_code: validRow.data.course_code,
                    course_name: validRow.data.course_name,
                    class: validRow.data.class,
                    location: validRow.data.location,
                    import_batch_id: importBatchId,
                },
            });
        }

        if (resolvedRows.length === 0) {
            return report();
        }

        const existingRows: {
            semester_id: string;
            lecturer_code: string;
            course_code: string;
            class: string;
        }[] = [];
        for (let start = 0; start < resolvedRows.length; start += EXISTING_QUERY_CHUNK_SIZE) {
            const chunk = resolvedRows.slice(start, start + EXISTING_QUERY_CHUNK_SIZE);
            const existing = await prisma.classTransaction.findMany({
                where: {
                    OR: chunk.map(({ row }) => ({
                        semester_id: row.semester_id,
                        lecturer_code: row.lecturer_code,
                        course_code: row.course_code,
                        class: row.class,
                    })),
                },
                select: {
                    semester_id: true,
                    lecturer_code: true,
                    course_code: true,
                    class: true,
                },
            });
            existingRows.push(...existing);
        }

        // Use MySQL's utf8mb4_unicode_ci sort keys so accent-equivalent values
        // (e.g. CÖMP6500 vs COMP6500) match the unique index accurately.
        const collationKeys = await prismaUserStore.collationKeys([
            ...resolvedRows.flatMap(({ row }) => [
                row.semester_id,
                row.lecturer_code,
                row.course_code,
                row.class,
            ]),
            ...existingRows.flatMap((row) => [
                row.semester_id,
                row.lecturer_code,
                row.course_code,
                row.class,
            ]),
        ]);
        const existingKeys = new Set(
            existingRows.map((row) => classTransactionKey(collationKeys, row))
        );

        const seenKeys = new Set<string>();
        const candidates: typeof resolvedRows = [];
        for (const candidate of resolvedRows) {
            const key = classTransactionKey(collationKeys, candidate.row);
            if (existingKeys.has(key)) {
                skippedCount += 1;
                errors.push({
                    line: candidate.line,
                    errors: ["Class transaction already exists in the system"],
                });
                continue;
            }
            if (seenKeys.has(key)) {
                skippedCount += 1;
                errors.push({
                    line: candidate.line,
                    errors: ["Duplicate record within the uploaded file"],
                });
                continue;
            }
            seenKeys.add(key);
            candidates.push(candidate);
        }

        if (candidates.length === 0) {
            return report();
        }

        const result = await prisma.classTransaction.createMany({
            data: candidates.map(({ row }) => row),
            skipDuplicates: true,
        });
        createdCount = result.count;

        const raceSkipped = candidates.length - createdCount;
        if (raceSkipped > 0) {
            skippedCount += raceSkipped;
            let dropped = candidates;
            if (createdCount > 0) {
                try {
                    const createdRows = await prisma.classTransaction.findMany({
                        where: { import_batch_id: importBatchId },
                        select: {
                            semester_id: true,
                            lecturer_code: true,
                            course_code: true,
                            class: true,
                        },
                    });
                    const createdKeys = new Set(
                        createdRows.map((row) => classTransactionKey(collationKeys, row))
                    );
                    dropped = candidates.filter(
                        ({ row }) => !createdKeys.has(classTransactionKey(collationKeys, row))
                    );
                } catch {
                    dropped = [];
                    errors.push({
                        line: 0,
                        errors: [
                            `${raceSkipped} row${raceSkipped === 1 ? "" : "s"} skipped as duplicate during concurrent import`,
                        ],
                    });
                }
            }
            for (const { line } of dropped) {
                errors.push({
                    line,
                    errors: ["Skipped as duplicate during concurrent import"],
                });
            }
        }

        return report();
    }

    static async deleteClassTransactions(params: {
        scope: RosterRemovalScope;
        confirm?: boolean | undefined;
        expectedCount?: number | undefined;
        expectedSnapshotToken?: string | undefined;
        includeRows?: boolean | undefined;
    }): Promise<ScopedRemovalResult> {
        const where = buildScopedWhere(params.scope);
        const scope = buildScopeSummary(params.scope);

        if (!params.confirm) {
            if (params.includeRows) {
                const rows = await prisma.classTransaction.findMany({
                    where,
                    select: {
                        id: true,
                        semester_id: true,
                        lecturer_code: true,
                        lecturer_name: true,
                        course_code: true,
                        course_name: true,
                        class: true,
                        location: true,
                        import_batch_id: true,
                    },
                });
                return {
                    confirmed: false,
                    matchingCount: rows.length,
                    snapshotToken: computeRemovalSnapshotToken(rows.map((row) => row.id)),
                    rows,
                    scope,
                };
            }
            const matchingRows = await prisma.classTransaction.findMany({
                where,
                select: { id: true },
            });
            return {
                confirmed: false,
                matchingCount: matchingRows.length,
                snapshotToken: computeRemovalSnapshotToken(matchingRows.map((row) => row.id)),
                scope,
            };
        }

        if (!params.expectedSnapshotToken) {
            throw new ServiceError(
                "expectedSnapshotToken is required when confirm is true",
                400
            );
        }

        return prisma.$transaction(async (tx) => {
            const matchingRows = await tx.classTransaction.findMany({
                where,
                select: { id: true },
            });
            if (matchingRows.length !== params.expectedCount) {
                throw new ServiceError(
                    `Expected ${params.expectedCount} matching row${params.expectedCount === 1 ? "" : "s"}, but found ${matchingRows.length}. Refresh the count and confirm again.`,
                    409
                );
            }
            const matchedIds = matchingRows.map((row) => row.id);
            if (computeRemovalSnapshotToken(matchedIds) !== params.expectedSnapshotToken) {
                throw new ServiceError(
                    "Matching rows changed since preview. Refresh the count and confirm again.",
                    409
                );
            }
            if (matchedIds.length === 0) {
                return { confirmed: true, matchingCount: 0, deletedCount: 0, scope };
            }
            const deletedCount = await deleteByIdChunks(matchedIds, (idChunk) =>
                tx.classTransaction.deleteMany({
                    where: { ...where, id: { in: idChunk } },
                })
            );
            // InnoDB DELETE reads latest committed rows rather than the
            // REPEATABLE READ snapshot; roll back if any previewed row disappeared
            // or a new matching row was committed concurrently.
            if (deletedCount !== params.expectedCount) {
                throw new ServiceError(
                    `Expected ${params.expectedCount} matching row${params.expectedCount === 1 ? "" : "s"}, but found ${deletedCount}. Refresh the count and confirm again.`,
                    409
                );
            }
            const extra = await tx.classTransaction.deleteMany({ where });
            if (extra.count > 0) {
                throw new ServiceError(
                    `Expected ${params.expectedCount} matching row${params.expectedCount === 1 ? "" : "s"}, but found ${deletedCount + extra.count}. Refresh the count and confirm again.`,
                    409
                );
            }
            return { confirmed: true, matchingCount: deletedCount, deletedCount, scope };
        }, removalSnapshot);
    }

    /** One page of the student enrolments, newest first, so a fresh import is on page 1. */
    static async listStudentEnrolments({ search, page, pageSize }: { search?: string | undefined } & PageRequest) {
        const where = {
            ...(search && {
                OR: [
                    { student_id: { contains: search } },
                    { student_name: { contains: search } },
                    { course_code: { contains: search } },
                    { class: { contains: search } },
                    { semester_id: { contains: search } },
                    { import_batch_id: { contains: search } },
                ],
            }),
        };
        const [total, items] = await Promise.all([
            prisma.studentListTransaction.count({ where }),
            prisma.studentListTransaction.findMany({ where, orderBy: { id: "desc" }, ...rowsOf({ page, pageSize }) }),
        ]);
        return { items, total, page, pageSize };
    }

    static async listStudentEnrolmentScopes() {
        return scopeChoices(...await Promise.all([
            prisma.studentListTransaction.groupBy({ by: ["semester_id"], orderBy: { semester_id: "asc" } }),
            prisma.studentListTransaction.groupBy({ by: ["import_batch_id"], orderBy: { import_batch_id: "asc" } }),
        ]));
    }

    /**
     * Imports student lab enrolments from a CSV buffer. Resolves the semester
     * per row from `term_code`, reports non-lab classes (not starting with "L"),
     * invalid rows, unknown semesters, and duplicates by line number, and stamps
     * an `import_batch_id` on every inserted row.
     */
    static async importStudentEnrolmentsFromCsv(buffer: Buffer): Promise<CsvImportReport> {
        let validation;
        try {
            validation = await parseCsvBufferWithSchema(
                buffer,
                studentRosterCsvRowSchema,
                "student_id"
            );
        } catch (error) {
            throw new ServiceError(getErrorMessage(error, "Failed to parse CSV file."), 400);
        }
        if (validation.totalRows === 0) {
            throw new ServiceError("CSV file has no data rows.", 400);
        }

        const importBatchId = randomUUID();
        const errors: CsvImportError[] = validation.failedRows.map((row) => ({
            line: row.row_number,
            errors: [row.error],
        }));
        let failedCount = validation.failedRows.length;
        let skippedCount = 0;
        let createdCount = 0;

        const report = (): CsvImportReport => ({
            totalParsed: validation.totalRows,
            createdCount,
            skippedCount,
            failedCount,
            importBatchId: createdCount > 0 ? importBatchId : null,
            errors: [...errors].sort((left, right) => left.line - right.line),
        });

        const { semesterByTermCode, refreshFailed } = await resolveSemestersByTermCode(
            validation.validRows.map((row) => row.data.term_code)
        );

        const resolvedRows: {
            line: number;
            row: {
                semester_id: string;
                student_id: string;
                student_name: string;
                course_code: string;
                class: string;
                import_batch_id: string;
            };
        }[] = [];

        for (const validRow of validation.validRows) {
            const semesterId = semesterByTermCode.get(validRow.data.term_code);
            if (!semesterId) {
                failedCount += 1;
                errors.push({
                    line: validRow.row_number,
                    errors: [
                        refreshFailed
                            ? `term_code: could not verify semester "${validRow.data.term_code}" (Bluejack unavailable)`
                            : `term_code: unknown semester "${validRow.data.term_code}"`,
                    ],
                });
                continue;
            }
            resolvedRows.push({
                line: validRow.row_number,
                row: {
                    semester_id: semesterId,
                    student_id: validRow.data.student_id,
                    student_name: validRow.data.student_name,
                    course_code: validRow.data.course_code,
                    class: validRow.data.class,
                    import_batch_id: importBatchId,
                },
            });
        }

        if (resolvedRows.length === 0) {
            return report();
        }

        const existingRows: {
            semester_id: string;
            student_id: string;
            course_code: string;
            class: string;
        }[] = [];
        for (let start = 0; start < resolvedRows.length; start += EXISTING_QUERY_CHUNK_SIZE) {
            const chunk = resolvedRows.slice(start, start + EXISTING_QUERY_CHUNK_SIZE);
            const existing = await prisma.studentListTransaction.findMany({
                where: {
                    OR: chunk.map(({ row }) => ({
                        semester_id: row.semester_id,
                        student_id: row.student_id,
                        course_code: row.course_code,
                        class: row.class,
                    })),
                },
                select: {
                    semester_id: true,
                    student_id: true,
                    course_code: true,
                    class: true,
                },
            });
            existingRows.push(...existing);
        }

        const collationKeys = await prismaUserStore.collationKeys([
            ...resolvedRows.flatMap(({ row }) => [
                row.semester_id,
                row.student_id,
                row.course_code,
                row.class,
            ]),
            ...existingRows.flatMap((row) => [
                row.semester_id,
                row.student_id,
                row.course_code,
                row.class,
            ]),
        ]);
        const existingKeys = new Set(
            existingRows.map((row) => studentEnrolmentKey(collationKeys, row))
        );

        const seenKeys = new Set<string>();
        const candidates: typeof resolvedRows = [];
        for (const candidate of resolvedRows) {
            const key = studentEnrolmentKey(collationKeys, candidate.row);
            if (existingKeys.has(key)) {
                skippedCount += 1;
                errors.push({
                    line: candidate.line,
                    errors: ["Student enrolment already exists in the system"],
                });
                continue;
            }
            if (seenKeys.has(key)) {
                skippedCount += 1;
                errors.push({
                    line: candidate.line,
                    errors: ["Duplicate record within the uploaded file"],
                });
                continue;
            }
            seenKeys.add(key);
            candidates.push(candidate);
        }

        if (candidates.length === 0) {
            return report();
        }

        const result = await prisma.studentListTransaction.createMany({
            data: candidates.map(({ row }) => row),
            skipDuplicates: true,
        });
        createdCount = result.count;

        const raceSkipped = candidates.length - createdCount;
        if (raceSkipped > 0) {
            skippedCount += raceSkipped;
            let dropped = candidates;
            if (createdCount > 0) {
                try {
                    const createdRows = await prisma.studentListTransaction.findMany({
                        where: { import_batch_id: importBatchId },
                        select: {
                            semester_id: true,
                            student_id: true,
                            course_code: true,
                            class: true,
                        },
                    });
                    const createdKeys = new Set(
                        createdRows.map((row) => studentEnrolmentKey(collationKeys, row))
                    );
                    dropped = candidates.filter(
                        ({ row }) => !createdKeys.has(studentEnrolmentKey(collationKeys, row))
                    );
                } catch {
                    dropped = [];
                    errors.push({
                        line: 0,
                        errors: [
                            `${raceSkipped} row${raceSkipped === 1 ? "" : "s"} skipped as duplicate during concurrent import`,
                        ],
                    });
                }
            }
            for (const { line } of dropped) {
                errors.push({
                    line,
                    errors: ["Skipped as duplicate during concurrent import"],
                });
            }
        }

        return report();
    }

    static async deleteStudentEnrolments(params: {
        scope: RosterRemovalScope;
        confirm?: boolean | undefined;
        expectedCount?: number | undefined;
        expectedSnapshotToken?: string | undefined;
        includeRows?: boolean | undefined;
    }): Promise<ScopedRemovalResult> {
        const where = buildScopedWhere(params.scope);
        const scope = buildScopeSummary(params.scope);

        if (!params.confirm) {
            if (params.includeRows) {
                const rows = await prisma.studentListTransaction.findMany({
                    where,
                    select: {
                        id: true,
                        semester_id: true,
                        student_id: true,
                        student_name: true,
                        course_code: true,
                        class: true,
                        import_batch_id: true,
                    },
                });
                return {
                    confirmed: false,
                    matchingCount: rows.length,
                    snapshotToken: computeRemovalSnapshotToken(rows.map((row) => row.id)),
                    rows,
                    scope,
                };
            }
            const matchingRows = await prisma.studentListTransaction.findMany({
                where,
                select: { id: true },
            });
            return {
                confirmed: false,
                matchingCount: matchingRows.length,
                snapshotToken: computeRemovalSnapshotToken(matchingRows.map((row) => row.id)),
                scope,
            };
        }

        if (!params.expectedSnapshotToken) {
            throw new ServiceError(
                "expectedSnapshotToken is required when confirm is true",
                400
            );
        }

        return prisma.$transaction(async (tx) => {
            const matchingRows = await tx.studentListTransaction.findMany({
                where,
                select: { id: true },
            });
            if (matchingRows.length !== params.expectedCount) {
                throw new ServiceError(
                    `Expected ${params.expectedCount} matching row${params.expectedCount === 1 ? "" : "s"}, but found ${matchingRows.length}. Refresh the count and confirm again.`,
                    409
                );
            }
            const matchedIds = matchingRows.map((row) => row.id);
            if (computeRemovalSnapshotToken(matchedIds) !== params.expectedSnapshotToken) {
                throw new ServiceError(
                    "Matching rows changed since preview. Refresh the count and confirm again.",
                    409
                );
            }
            if (matchedIds.length === 0) {
                return { confirmed: true, matchingCount: 0, deletedCount: 0, scope };
            }
            const deletedCount = await deleteByIdChunks(matchedIds, (idChunk) =>
                tx.studentListTransaction.deleteMany({
                    where: { ...where, id: { in: idChunk } },
                })
            );
            // InnoDB DELETE reads latest committed rows rather than the
            // REPEATABLE READ snapshot; roll back if any previewed row disappeared
            // or a new matching row was committed concurrently.
            if (deletedCount !== params.expectedCount) {
                throw new ServiceError(
                    `Expected ${params.expectedCount} matching row${params.expectedCount === 1 ? "" : "s"}, but found ${deletedCount}. Refresh the count and confirm again.`,
                    409
                );
            }
            const extra = await tx.studentListTransaction.deleteMany({ where });
            if (extra.count > 0) {
                throw new ServiceError(
                    `Expected ${params.expectedCount} matching row${params.expectedCount === 1 ? "" : "s"}, but found ${deletedCount + extra.count}. Refresh the count and confirm again.`,
                    409
                );
            }
            return { confirmed: true, matchingCount: deletedCount, deletedCount, scope };
        }, removalSnapshot);
    }
}
