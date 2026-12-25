import { prisma } from "../../prisma/client.js";
import { retryOnDeadlock } from "../../utils/database/retryOnDeadlock.js";
import { ServiceError } from "../../utils/response/response.js";
import { ProjectStatus, SCC_REVIEW_MIN_GRADE } from "../project/projectStatus.js";

export interface ReviewInput {
    project_id: number;
    is_recommended: number;
    feedback?: string | undefined;
}

const notAwaitingReview = () => new ServiceError(
    "This project isn't waiting for an SCC review. Refresh the page and try again.",
    409,
);

export default class ReviewedProjectService {
    /**
     * SCC review: records whether the project is recommended and moves it from
     * Graded to Reviewed, in one transaction. Only a project in the SCC queue
     * (Graded, with a grade of at least SCC_REVIEW_MIN_GRADE) can be reviewed.
     */
    static async recordReview(params: ReviewInput) {
        if (!Number.isSafeInteger(params.project_id) || params.project_id <= 0 ||
            (params.is_recommended !== 0 && params.is_recommended !== 1)) {
            throw new ServiceError("Invalid review decision");
        }

        return retryOnDeadlock(() => prisma.$transaction(async (tx) => {
            const project = await tx.projectDetail.findUnique({
                where: { project_id: params.project_id },
                select: { id: true },
            });
            if (!project) {
                throw new ServiceError("Project not found", 404);
            }

            // Move the status first, and only from Graded. The UPDATE locks the
            // row and checks its latest committed status, so of two reviews of
            // the same project, the second one finds it Reviewed and gets 409.
            // It names the row by id for the reason given in ProjectStatus.
            const moved = await tx.projectDetail.updateMany({
                where: { id: project.id, status_id: ProjectStatus.Graded },
                data: { status_id: ProjectStatus.Reviewed },
            });
            if (moved.count === 0) {
                throw notAwaitingReview();
            }

            // A lecturer can correct the grade while the project is Graded. A
            // plain read would see the transaction's snapshot, taken by the read
            // above, which can be older than a correction that committed while
            // the UPDATE waited for the row. A locking read sees the latest
            // committed grade and keeps it until this transaction ends.
            // (LOCK IN SHARE MODE, unlike FOR SHARE, also works on MariaDB.)
            const [assessment] = await tx.$queryRaw<{ grade: number }[]>`
                SELECT grade FROM assessment WHERE project_id = ${params.project_id} LOCK IN SHARE MODE`;
            if (!assessment || assessment.grade < SCC_REVIEW_MIN_GRADE) {
                // Rolls back the status change above.
                throw notAwaitingReview();
            }

            await tx.reviewedProject.create({
                data: {
                    project_id: params.project_id,
                    is_recommended: params.is_recommended,
                    feedback: params.feedback ?? "",
                    created_at: new Date()
                }
            });
            return "Project Successfully Reviewed";
        }));
    }
}
