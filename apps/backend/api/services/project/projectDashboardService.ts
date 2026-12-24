import { prisma } from "../../prisma/client.js";
import type { Prisma } from "../../prisma/generated/prisma/client.js";
import { rowsOf, type PageRequest } from "../../utils/paging/paging.js";
import { ServiceError } from "../../utils/response/response.js";
import { idKey } from "../student/studentService.js";
import { formatProjects, projectWithChildren } from "./projectService.js";
import { ProjectStatus, SCC_REVIEW_MIN_GRADE } from "./projectStatus.js";

/** The admin dashboard's lists, one per workflow status. */
export const adminLists = ["submitted", "graded", "reviewed", "outstanding"] as const;
/** The SCC and HoP dashboards' lists: the projects they decided on, and the ones waiting for them. */
export const reviewerLists = ["reviewed", "not reviewed"] as const;

/** Best grade first, and the newest first among equal grades. */
const bestFirst = [
    { assessment: { grade: "desc" } },
    { id: "desc" }
] satisfies Prisma.ProjectOrderByWithRelationInput[];

/** What a reviewer's card shows. withReviewDetails moves the names next to the ids. */
const projectForReview = {
    ...projectWithChildren,
    projectDetail: {
        include: {
            major: { select: { name: true } },
            category: { select: { name: true } }
        }
    },
    assessment: true
} as const;

/** Matches a project title, or a group member's NIM or name. */
const memberSearch = (search?: string) => search
    ? {
        OR: [
            { projectDetail: { title: { contains: search } } },
            {
                projectGroups: {
                    some: {
                        OR: [
                            { student_id: { contains: search } },
                            { student_name: { contains: search } }
                        ]
                    }
                }
            }
        ]
    }
    : {};

/** The size of each of a dashboard's lists, as "count <list>". The pages show it for the lists that aren't open too. */
async function countLists<List extends string>(lists: Record<List, Prisma.ProjectWhereInput>) {
    const counts = await Promise.all(
        Object.entries<Prisma.ProjectWhereInput>(lists).map(async ([list, where]) =>
            [`count ${list}`, await prisma.project.count({ where })] as const)
    );
    return Object.fromEntries(counts) as Record<`count ${List}`, number>;
}

/**
 * Adds the lecturer's name and the major, category and course names a reviewer
 * sees on a card. Lecturers and courses have no relation to a project, so each
 * takes one query for all of the projects together.
 */
async function withReviewDetails<T extends {
    lecturer_id: string;
    projectDetail: { course_id: string; major: { name: string }; category: { name: string } } | null;
}>(projects: T[]) {
    const [lecturers, courses] = await Promise.all([
        prisma.user.findMany({
            where: { lecturer_code: { in: [...new Set(projects.map((project) => project.lecturer_id))] } },
            select: { lecturer_code: true, name: true }
        }),
        prisma.classTransaction.groupBy({
            by: ["course_code", "course_name"],
            where: { course_code: { in: [...new Set(projects.map((project) => project.projectDetail!.course_id))] } },
            _min: { id: true },
            orderBy: { _min: { id: "desc" } }
        })
    ]);
    const lecturerNames = new Map(lecturers.map((lecturer) => [idKey(lecturer.lecturer_code!), lecturer.name]));
    // A course whose classes don't all have the same name goes by its oldest
    // class. That one comes last here, and the last entry of a key stays.
    const courseNames = new Map(courses.map((course) => [idKey(course.course_code), course.course_name]));

    return projects.map((project) => {
        const { major, category, ...projectDetail } = project.projectDetail!;
        return {
            ...project,
            lecturer_name: lecturerNames.get(idKey(project.lecturer_id)) ?? null,
            projectDetail: {
                ...projectDetail,
                major_name: major.name,
                category_name: category.name,
                course_name: courseNames.get(idKey(projectDetail.course_id)) ?? null
            },
        };
    });
}

export interface AdminDashboardFilters {
    search?: string | undefined;
    majorFilter?: string | undefined;
    categoryFilter?: string | undefined;
    semester_id?: string | undefined;
}

/**
 * The project dashboards. Each answer holds one page of the requested list, and
 * the size of all of the dashboard's lists.
 */
export default class ProjectDashboardService {
    /** Major choices assigned to the authenticated Head of Program. */
    static async getHopMajors(userId: number) {
        if (!Number.isSafeInteger(userId) || userId <= 0) {
            throw new ServiceError("Unauthorized", 401);
        }
        const assignments = await prisma.hoPMajor.findMany({
            where: { user_id: userId },
            select: { major: { select: { id: true, name: true } } },
            orderBy: { major_id: "asc" }
        });
        return assignments.map(({ major }) => major);
    }

    /** Every project, split by workflow status. */
    static async getAdminDashboard(params: AdminDashboardFilters & PageRequest & { list: (typeof adminLists)[number] }) {
        const withStatus = (statusId: number) => ({
            projectDetail: {
                status_id: statusId,
                ...(params.majorFilter && { major_id: Number(params.majorFilter) }),
                ...(params.categoryFilter && { category_id: Number(params.categoryFilter) }),
                ...(params.semester_id && { semester_id: params.semester_id })
            },
            ...(params.search && {
                OR: [
                    { projectDetail: { title: { contains: params.search } } },
                    { projectGroups: { some: { student_name: { contains: params.search } } } },
                    { projectGroups: { some: { student_id: { contains: params.search } } } },
                    { projectGroups: { some: { student_binusian_id: { contains: params.search } } } }
                ]
            }),
        });
        const lists = {
            "submitted": withStatus(ProjectStatus.Submitted),
            "graded": withStatus(ProjectStatus.Graded),
            "reviewed": withStatus(ProjectStatus.Reviewed),
            "outstanding": withStatus(ProjectStatus.Finalized)
        };

        const [counts, projects] = await Promise.all([
            countLists(lists),
            prisma.project.findMany({
                where: lists[params.list],
                include: { ...projectWithChildren, assessment: true },
                orderBy: bestFirst,
                ...rowsOf(params)
            })
        ]);
        return {
            ...counts,
            items: formatProjects(projects),
            total: counts[`count ${params.list}`],
            page: params.page,
            pageSize: params.pageSize
        };
    }

    /**
     * Head of Program: finalized projects of their major (optionally only
     * outstanding or not), and recommended ones still waiting for a decision.
     */
    static async getHopDashboard(
        params: {
            list: (typeof reviewerLists)[number];
            major_id: string;
            semester_id: string;
            is_outstanding?: string | undefined;
            search?: string | undefined;
        } & PageRequest,
        userId: number,
    ) {
        if (!Number.isSafeInteger(userId) || userId <= 0) {
            throw new ServiceError("Unauthorized", 401);
        }
        const assignment = await prisma.hoPMajor.findFirst({
            where: { user_id: userId, major_id: Number(params.major_id) },
            select: { id: true },
        });
        if (!assignment) {
            throw new ServiceError("You are not assigned to this major", 403);
        }

        const searchCondition = memberSearch(params.search);
        const lists = {
            "reviewed": {
                projectDetail: {
                    semester_id: params.semester_id,
                    major_id: Number(params.major_id),
                    status_id: ProjectStatus.Finalized
                },
                ...(params.is_outstanding ? { outstandingProject: { is_outstanding: Number(params.is_outstanding) } } : {}),
                ...searchCondition
            },
            "not reviewed": {
                projectDetail: {
                    semester_id: params.semester_id,
                    major_id: Number(params.major_id),
                    status_id: ProjectStatus.Reviewed
                },
                reviewedProject: { is_recommended: 1 },
                ...searchCondition
            }
        };

        const [counts, projects] = await Promise.all([
            countLists(lists),
            prisma.project.findMany({
                where: lists[params.list],
                include: { ...projectForReview, outstandingProject: true },
                orderBy: bestFirst,
                ...rowsOf(params)
            })
        ]);
        return {
            ...counts,
            items: await withReviewDetails(formatProjects(projects)),
            total: counts[`count ${params.list}`],
            page: params.page,
            pageSize: params.pageSize
        };
    }

    /**
     * Subject Content Coordinator: projects already reviewed (optionally only
     * recommended or not), and graded ones scoring 4+ still waiting for review.
     */
    static async getSccDashboard(params: {
        list: (typeof reviewerLists)[number];
        semester_id: string;
        major_id?: string | undefined;
        is_recommended?: string | undefined;
        search?: string | undefined;
    } & PageRequest) {
        const searchCondition = memberSearch(params.search);
        const majorCondition = params.major_id ? { major_id: Number(params.major_id) } : {};
        const lists = {
            "reviewed": {
                projectDetail: {
                    semester_id: params.semester_id,
                    ...majorCondition,
                    status_id: { gte: ProjectStatus.Reviewed },
                },
                ...searchCondition,
                ...(params.is_recommended ? { reviewedProject: { is_recommended: Number(params.is_recommended) } } : {}),
            },
            "not reviewed": {
                projectDetail: {
                    semester_id: params.semester_id,
                    ...majorCondition,
                    status_id: ProjectStatus.Graded,
                },
                assessment: { grade: { gte: SCC_REVIEW_MIN_GRADE } },
                ...searchCondition
            }
        };

        const [counts, projects] = await Promise.all([
            countLists(lists),
            prisma.project.findMany({
                where: lists[params.list],
                include: { ...projectForReview, reviewedProject: true },
                orderBy: bestFirst,
                ...rowsOf(params)
            })
        ]);
        return {
            ...counts,
            items: await withReviewDetails(formatProjects(projects)),
            total: counts[`count ${params.list}`],
            page: params.page,
            pageSize: params.pageSize
        };
    }
}
