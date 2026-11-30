import { prisma } from "../../prisma/client.js";
import { ServiceError } from "../../utils/response/response.js";

export interface OutstandingDecisionInput {
    project_id: number;
    is_outstanding: number;
    feedback?: string | undefined;
}

export default class OutstandingProjectService {
    /** Head of Program decision: records whether the project is outstanding and moves it to Finalized (4). */
    static async recordDecision(params: OutstandingDecisionInput, userId: number) {
        if (!Number.isSafeInteger(userId) || userId <= 0 ||
            !Number.isSafeInteger(params.project_id) || params.project_id <= 0 ||
            (params.is_outstanding !== 0 && params.is_outstanding !== 1)) {
            throw new ServiceError("Invalid outstanding decision");
        }

        return prisma.$transaction(async (tx) => {
            const project = await tx.projectDetail.findUnique({
                where: { project_id: params.project_id },
                select: { major_id: true },
            });
            if (!project) {
                throw new ServiceError("Project not found", 404);
            }
            const assignment = await tx.hoPMajor.findFirst({
                where: { user_id: userId, major_id: project.major_id },
                select: { id: true },
            });
            if (!assignment) {
                throw new ServiceError("You are not assigned to this major", 403);
            }

            await tx.outstandingProject.create({
                data: {
                    project_id: params.project_id,
                    is_outstanding: params.is_outstanding,
                    feedback: params.feedback ?? "",
                    created_at: new Date()
                }
            });

            await tx.projectDetail.update({
                where: { project_id: params.project_id },
                data: { status_id: 4 }
            });
            return "Project Successfully Finalized";
        });
    }
}
