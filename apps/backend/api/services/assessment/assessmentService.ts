import { prisma } from "../../prisma/client.js";
import { ServiceError } from "../../utils/response/response.js";

export interface GradeClassInput {
    semester_id: string;
    course_id: string;
    class: string;
    lecturer_id: string;
    assessments: { project_id: string; grade: number; reason?: string | undefined }[];
}

export default class AssessmentService {
    /** Grades every project of the class, marks them Graded (2) and finalizes the class, in one transaction. */
    static async gradeClass(params: GradeClassInput, authenticatedLecturerId: string) {
        if (!authenticatedLecturerId.trim()) {
            throw new ServiceError("Unauthorized", 401);
        }
        const projectIds = params.assessments.map((assessment) => Number(assessment.project_id));
        if (projectIds.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
            new Set(projectIds).size !== projectIds.length) {
            throw new ServiceError("Assessment project IDs must be unique positive integers");
        }

        return prisma.$transaction(async (tx) => {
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
                    select: { project_id: true },
                });
                if (classProjects.length !== projectIds.length) {
                    throw new ServiceError("Every assessed project must belong to this class", 403);
                }
            }

            await Promise.all(params.assessments.map((assessment) =>
                tx.assessment.create({
                    data: {
                        project_id: Number(assessment.project_id),
                        grade: assessment.grade,
                        reason: assessment.reason ?? "",
                        created_at: new Date()
                    }
                })
            ));

            await Promise.all(params.assessments.map((assessment) =>
                tx.projectDetail.update({
                    where: { project_id: Number(assessment.project_id) },
                    data: { status_id: 2 }
                })
            ));

            return tx.class.create({
                data: {
                    semester_id: params.semester_id,
                    course_id: params.course_id,
                    class: params.class,
                    lecturer_id: authenticatedLecturerId,
                    finalized_at: new Date()
                }
            });
        });
    }
}
