import { prisma } from "../../prisma/client.js";
import { retryOnDeadlock } from "../../utils/database/retryOnDeadlock.js";
import { ServiceError } from "../../utils/response/response.js";
import { ProjectStatus } from "../project/projectStatus.js";

export interface GradeClassInput {
    semester_id: string;
    course_id: string;
    class: string;
    lecturer_id: string;
    /** `version` is the project's version when the lecturer's page loaded it. */
    assessments: { project_id: string; version: number; grade: number; reason?: string | undefined }[];
}

const PAGE_OUT_OF_DATE =
    "Some of this class's projects were uploaded, changed or graded after the page loaded, so nothing was saved. Check them and finalize again.";

export default class AssessmentService {
    /**
     * Grades every project of the class, moves them from Submitted to Graded
     * and finalizes the class, in one transaction. If any project is no longer
     * Submitted, or was resubmitted after the lecturer's page loaded it, or a
     * Submitted project isn't in the list, nothing is written (409).
     */
    static async gradeClass(params: GradeClassInput, authenticatedLecturerId: string) {
        if (!authenticatedLecturerId.trim()) {
            throw new ServiceError("Unauthorized", 401);
        }
        const projectIds = params.assessments.map((assessment) => Number(assessment.project_id));
        if (projectIds.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
            new Set(projectIds).size !== projectIds.length) {
            throw new ServiceError("Assessment project IDs must be unique positive integers");
        }

        return retryOnDeadlock(() => prisma.$transaction(async (tx) => {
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

            const inThisClass = {
                semester_id: params.semester_id,
                course_id: params.course_id,
                class: params.class,
            };
            if (projectIds.length > 0) {
                const classProjects = await tx.projectDetail.findMany({
                    where: { project_id: { in: projectIds }, ...inThisClass },
                    select: { id: true },
                });
                if (classProjects.length !== projectIds.length) {
                    throw new ServiceError("Every assessed project must belong to this class", 403);
                }

                // Move the status first, only from Submitted, and only for the
                // version the lecturer's page showed. The UPDATE locks each row
                // and checks its latest committed status and version, so a
                // project graded or resubmitted by another request since the page
                // loaded is caught here and the whole batch rolls back.
                // It names the rows by id for the reason given in ProjectStatus.
                const graded = await tx.projectDetail.updateMany({
                    where: {
                        id: { in: classProjects.map((project) => project.id) },
                        status_id: ProjectStatus.Submitted,
                        OR: params.assessments.map((assessment) => ({
                            project_id: Number(assessment.project_id),
                            version: assessment.version,
                        })),
                    },
                    data: { status_id: ProjectStatus.Graded },
                });
                if (graded.count !== projectIds.length) {
                    throw new ServiceError(PAGE_OUT_OF_DATE, 409);
                }

                const createdAt = new Date();
                await tx.assessment.createMany({
                    data: params.assessments.map((assessment) => ({
                        project_id: Number(assessment.project_id),
                        grade: assessment.grade,
                        reason: assessment.reason ?? "",
                        created_at: createdAt,
                    })),
                });
            }

            // The page lists every project of the class, so one that is still
            // Submitted here was uploaded after the page loaded. Finalizing now
            // would leave it without a grade. Graded projects don't have to be
            // listed, so one uploaded after the class was finalized can still be
            // graded.
            const notListed = await tx.projectDetail.count({
                where: { ...inThisClass, status_id: ProjectStatus.Submitted },
            });
            if (notListed > 0) {
                throw new ServiceError(PAGE_OUT_OF_DATE, 409);
            }

            return tx.class.create({
                data: {
                    semester_id: params.semester_id,
                    course_id: params.course_id,
                    class: params.class,
                    lecturer_id: authenticatedLecturerId,
                    finalized_at: new Date()
                }
            });
        }));
    }
}
