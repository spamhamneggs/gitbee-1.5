import { prisma } from "../../prisma/client.js";
import { retryOnDeadlock } from "../../utils/database/retryOnDeadlock.js";
import { ServiceError } from "../../utils/response/response.js";
import { ProjectStatus } from "../project/projectStatus.js";

export interface OutstandingDecisionInput {
    project_id: number;
    is_outstanding: number;
    feedback?: string | undefined;
}

const notAwaitingDecision = () => new ServiceError(
    "This project isn't waiting for a Head of Program decision. Refresh the page and try again.",
    409,
);

export default class OutstandingProjectService {
    /**
     * Head of Program decision: records whether the project is outstanding and
     * moves it from Reviewed to Finalized, in one transaction. Only a project
     * the SCC recommended can be decided.
     */
    static async recordDecision(params: OutstandingDecisionInput, userId: number) {
        if (!Number.isSafeInteger(userId) || userId <= 0 ||
            !Number.isSafeInteger(params.project_id) || params.project_id <= 0 ||
            (params.is_outstanding !== 0 && params.is_outstanding !== 1)) {
            throw new ServiceError("Invalid outstanding decision");
        }

        return retryOnDeadlock(() => prisma.$transaction(async (tx) => {
            const project = await tx.projectDetail.findUnique({
                where: { project_id: params.project_id },
                select: { id: true, major_id: true },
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

            // Move the status first, and only from Reviewed. The UPDATE locks the
            // row and checks its latest committed status, so of two decisions on
            // the same project, the second one finds it Finalized and gets 409.
            // It names the row by id for the reason given in ProjectStatus.
            const moved = await tx.projectDetail.updateMany({
                where: { id: project.id, status_id: ProjectStatus.Reviewed },
                data: { status_id: ProjectStatus.Finalized },
            });
            if (moved.count === 0) {
                throw notAwaitingDecision();
            }

            const review = await tx.reviewedProject.findUnique({
                where: { project_id: params.project_id },
                select: { is_recommended: true },
            });
            if (review?.is_recommended !== 1) {
                // Rolls back the status change above.
                throw notAwaitingDecision();
            }

            await tx.outstandingProject.create({
                data: {
                    project_id: params.project_id,
                    is_outstanding: params.is_outstanding,
                    feedback: params.feedback ?? "",
                    created_at: new Date()
                }
            });
            return "Project Successfully Finalized";
        }));
    }
}
