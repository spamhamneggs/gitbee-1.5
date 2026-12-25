import { prisma } from "../../prisma/client.js";
import { Prisma } from "../../prisma/generated/prisma/client.js";
import { retryOnDeadlock } from "../../utils/database/retryOnDeadlock.js";
import { ServiceError } from "../../utils/response/response.js";
import { ProjectStatus } from "../project/projectStatus.js";

/** The lecturer's page rates projects with 1 to 5 stars. */
export const MIN_GRADE = 1;
export const MAX_GRADE = 5;

export interface GradeClassInput {
    semester_id: string;
    course_id: string;
    class: string;
    lecturer_id: string;
    /** `version` is the project's version when the lecturer's page loaded it. */
    assessments: { project_id: number; version: number; grade: number; reason?: string | undefined }[];
}

// Also sent for a refused correction, so it doesn't say "finalize".
const PAGE_OUT_OF_DATE =
    "Some of this class's projects were uploaded, changed or graded after the page loaded, so nothing was saved. Check them and try again.";

export default class AssessmentService {
    /**
     * Grades the listed projects of the class and finalizes the class, in one
     * transaction. A request is either a finalize, which gives Submitted
     * projects their first grade, or corrections of Graded projects, never
     * both. Nothing is written (409) if a listed project has moved past Graded,
     * or changed since the lecturer's page loaded it, or if a finalize leaves
     * out a Submitted project of the class or lists a Graded one.
     *
     * Each grade adds 1 to the project's version, like a resubmission does, so
     * a second grading sent from a page loaded before the first is refused
     * instead of silently replacing it.
     */
    static async gradeClass(params: GradeClassInput, authenticatedLecturerId: string) {
        if (!authenticatedLecturerId.trim()) {
            throw new ServiceError("Unauthorized", 401);
        }
        if (params.assessments.length === 0) {
            throw new ServiceError("Grade at least one project");
        }
        const projectIds = params.assessments.map((assessment) => assessment.project_id);
        if (projectIds.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
            new Set(projectIds).size !== projectIds.length) {
            throw new ServiceError("Assessment project IDs must be unique positive integers");
        }
        if (params.assessments.some(({ grade }) => !Number.isInteger(grade) || grade < MIN_GRADE || grade > MAX_GRADE)) {
            throw new ServiceError(`Grades must be whole numbers from ${MIN_GRADE} to ${MAX_GRADE}`);
        }

        const inThisClass = {
            semester_id: params.semester_id,
            course_id: params.course_id,
            class: params.class,
        };

        try {
            return await retryOnDeadlock(() => prisma.$transaction(async (tx) => {
                const assignment = await tx.classTransaction.findFirst({
                    where: {
                        semester_id: params.semester_id,
                        course_code: params.course_id,
                        class: params.class,
                        lecturer_code: authenticatedLecturerId,
                    },
                    select: { id: true },
                });
                if (!assignment) {
                    throw new ServiceError("You are not assigned to this class", 403);
                }

                const classProjects = await tx.projectDetail.findMany({
                    where: { project_id: { in: projectIds }, ...inThisClass },
                    select: { id: true },
                });
                if (classProjects.length !== projectIds.length) {
                    throw new ServiceError("Every assessed project must belong to this class", 403);
                }

                // Move the status first, only from Submitted or Graded, and only
                // for the version the lecturer's page showed. Each UPDATE locks
                // its rows and checks their latest committed status and version,
                // so a project resubmitted, graded or reviewed by another request
                // since the page loaded is caught here and the whole batch rolls
                // back. The version always changes, so a Graded project that
                // stays Graded still counts as 1 whatever the driver reports.
                // Two UPDATEs, so the counts say whether this request grades a
                // Submitted project (a finalize) or only corrects grades.
                // A finalize that also lists Graded projects is refused: the page
                // before Task 7.2 finalized with every project of the class and
                // 1 star for any it hadn't rated, so a page left open across the
                // deploy would otherwise reset the class's grades to 1 star.
                // They name the rows by id for the reason given in ProjectStatus.
                const atLoadedVersions = {
                    id: { in: classProjects.map((project) => project.id) },
                    OR: params.assessments.map((assessment) => ({
                        project_id: assessment.project_id,
                        version: assessment.version,
                    })),
                };
                const firstGrades = await tx.projectDetail.updateMany({
                    where: { ...atLoadedVersions, status_id: ProjectStatus.Submitted },
                    data: { status_id: ProjectStatus.Graded, version: { increment: 1 } },
                });
                if (firstGrades.count > 0 && firstGrades.count !== projectIds.length) {
                    throw new ServiceError(PAGE_OUT_OF_DATE, 409);
                }
                const corrections = firstGrades.count > 0 ? { count: 0 } : await tx.projectDetail.updateMany({
                    where: { ...atLoadedVersions, status_id: ProjectStatus.Graded },
                    data: { version: { increment: 1 } },
                });
                if (firstGrades.count + corrections.count !== projectIds.length) {
                    throw new ServiceError(PAGE_OUT_OF_DATE, 409);
                }

                // The project_detail rows locked above keep any other grading of
                // these projects waiting, so the upsert's read and write can't race.
                // A corrected grade keeps the assessment's created_at.
                const createdAt = new Date();
                for (const assessment of params.assessments) {
                    const values = { grade: assessment.grade, reason: assessment.reason ?? "" };
                    await tx.assessment.upsert({
                        where: { project_id: assessment.project_id },
                        create: { project_id: assessment.project_id, ...values, created_at: createdAt },
                        update: values,
                    });
                }

                // Finalizing lists every ungraded project of the class, so one
                // that is still Submitted here was uploaded after the page loaded.
                // Finalizing now would leave it without a grade. Graded projects
                // don't have to be listed, so one uploaded after the class was
                // finalized can still be graded on its own. A request that only
                // corrects grades isn't a finalize and doesn't need the list.
                if (firstGrades.count > 0) {
                    const notListed = await tx.projectDetail.count({
                        where: { ...inThisClass, status_id: ProjectStatus.Submitted },
                    });
                    if (notListed > 0) {
                        throw new ServiceError(PAGE_OUT_OF_DATE, 409);
                    }
                }

                // The first finalization's row stays as it is. A correction
                // upserts it too, in case its class has none (the student and
                // lecturer pages show grades only once the class has a row).
                return tx.class.upsert({
                    where: { class_finalization_key: inThisClass },
                    create: {
                        ...inThisClass,
                        lecturer_id: authenticatedLecturerId,
                        finalized_at: new Date(),
                    },
                    update: {},
                });
            }));
        } catch (error) {
            // Prisma's upsert reads, then inserts. Another grading of the same
            // class that committed its row in between makes the insert fail on
            // the class key. The page is out of date, as above.
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === "P2002" &&
                error.meta?.modelName === "Class"
            ) {
                throw new ServiceError(PAGE_OUT_OF_DATE, 409);
            }
            throw error;
        }
    }
}
