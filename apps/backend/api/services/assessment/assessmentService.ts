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

export default class AssessmentService {
    /**
     * Grades every project of the class, moves them from Submitted to Graded
     * and finalizes the class, in one transaction. If any project is no longer
     * Submitted, or was resubmitted after the lecturer's page loaded it, nothing
     * is written (409).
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

            if (projectIds.length > 0) {
                const classProjects = await tx.projectDetail.findMany({
                    where: {
                        project_id: { in: projectIds },
                        semester_id: params.semester_id,
                        course_id: params.course_id,
                        class: params.class,
                    },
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
                    throw new ServiceError(
                        "Some of these projects were graded or changed after the page loaded. Refresh the page and check them again.",
                        409,
                    );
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
