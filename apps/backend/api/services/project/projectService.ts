import { prisma } from "../../prisma/client.js";
import { Prisma } from "../../prisma/generated/prisma/client.js";
import { retryOnDeadlock } from "../../utils/database/retryOnDeadlock.js";
import { rowsOf, type PageRequest } from "../../utils/paging/paging.js";
import { ServiceError } from "../../utils/response/response.js";
import { groupByNumber } from "../group/groupService.js";
import { storableClassRef } from "../student/studentService.js";
import { ProjectStatus } from "./projectStatus.js";

/** What every page that shows projects loads, in one query per table however many projects there are. */
export const projectWithChildren = {
    projectDetail: true,
    projectGroups: true,
    galleries: true,
    projectTechnologies: { include: { technology: { select: { name: true } } } }
} as const;

type FormattableProject = {
    projectGroups: { id: number; project_id: number }[];
    galleries: { id: number; project_id: number }[];
    projectTechnologies: { id: number; project_id: number; technology_id: number; technology: { name: string } }[];
};

/**
 * Drops the row ids from a project's group and technology rows, and puts each
 * technology's name next to its id. Gallery rows keep their id: a project can
 * have the same image twice, and the pages need to tell the two apart.
 */
export const formatProjects = <T extends FormattableProject>(projects: T[]) => {
    return projects.map((project) => {
        const updatedProjectGroups = project.projectGroups.map(group => {
            const { id, project_id, ...otherAttributes } = group;
            return otherAttributes;
        });

        const updatedGalleries = project.galleries.map(gallery => {
            const { project_id, ...otherAttributes } = gallery;
            return otherAttributes;
        });

        const updatedProjectTechnologies = project.projectTechnologies.map(projectTechnology => {
            const { id, project_id, technology, ...otherAttributes } = projectTechnology;
            return { ...otherAttributes, technology_name: technology.name };
        });

        return {
            ...project,
            projectGroups: updatedProjectGroups,
            galleries: updatedGalleries,
            projectTechnologies: updatedProjectTechnologies
        };
    });
};

export interface SubmitProjectInput {
    lecturer_id: string;
    student_leader_id: string;
    title: string;
    semester_id: string;
    course_id: string;
    class: string;
    github_link: string;
    project_link: string;
    documentation: string;
    video_link: string;
    thumbnail: string;
    description: string;
    category_id: number;
    major_id: number;
    gallery: string[];
    technology_ids: number[];
    group: number;
}

export interface ExploreFilters {
    search?: string | undefined;
    categoryFilter?: string | undefined;
    majorFilter?: string | undefined;
    technologyFilter?: string | undefined;
}

export interface ClassFilter {
    semester_id: string;
    course_id: string;
    class: string;
}

export default class ProjectService {
    /**
     * Creates the group's project, or updates the one it already has while it
     * is still Submitted, in one transaction. Only the signed-in student can
     * lead, only a member can submit, and the lecturer must be one assigned to
     * the class. The members never come from the request: a first submit saves
     * the reserved group as it is, and a resubmit keeps the saved members.
     *
     * Finalizing the class doesn't close uploads. A lecturer can finalize
     * before every group has uploaded, and a group that uploads afterwards is
     * graded on its own (the lecturer's page shows Finalize again). What does
     * close is each project once it is graded: see the Submitted check below.
     */
    static async submitProject(params: SubmitProjectInput, requesterNim: unknown) {
        if (typeof requesterNim !== "string" || !requesterNim || requesterNim !== params.student_leader_id) {
            throw new ServiceError("The project leader must match the signed-in student.", 403);
        }

        const whereCondition = {
            semester_id: params.semester_id,
            course_id: params.course_id,
            class: params.class,
            group: Number(params.group)
        };

        try {
            const submitted = await retryOnDeadlock(() => prisma.$transaction(async (tx) => {
                // Match the same columns as the project_detail unique key
                // (semester/course/class/group). If the lookup filtered on other
                // columns (lecturer, group member), a resubmit could miss the old
                // project, hit the unique key on insert, and 409 on every try.
                const existingProject = await tx.project.findFirst({
                    where: { projectDetail: whereCondition },
                    select: { id: true, projectGroups: { select: { student_id: true } } }
                });
                // A resubmit checks the members saved by the first submit, which
                // saved the reserved group.
                const roster = existingProject ? [] : await tx.temporaryGroup.findMany({
                    where: whereCondition,
                    orderBy: { id: "asc" }
                });
                const members = existingProject?.projectGroups ?? roster;
                if (!members.some((member) => member.student_id === requesterNim)) {
                    return null;
                }

                // The project's lecturer decides whose history and review cards
                // show it, so a student can't name one who doesn't teach the class.
                const lecturerAssignment = await tx.classTransaction.findFirst({
                    where: {
                        semester_id: params.semester_id,
                        course_code: params.course_id,
                        class: params.class,
                        lecturer_code: params.lecturer_id,
                    },
                    select: { semester_id: true, course_code: true, class: true, lecturer_code: true },
                });
                if (!lecturerAssignment) {
                    throw new ServiceError("The lecturer must be assigned to this class.", 400);
                }
                // The match above ignores case, trailing spaces and accents (the
                // column collation), so save the class record's spelling, not the
                // request's: code that compares these values exactly still finds them.
                // A semester, course or class too long for project_detail keeps the
                // request's spelling. The lecturer code always fits project's column.
                const canonical = {
                    lecturer_id: lecturerAssignment.lecturer_code,
                    ...storableClassRef({
                        semester_id: lecturerAssignment.semester_id,
                        course_id: lecturerAssignment.course_code,
                        class: lecturerAssignment.class,
                    }, params),
                };

                const content = {
                    title: params.title,
                    github_link: params.github_link,
                    project_link: params.project_link,
                    documentation: params.documentation,
                    video_link: params.video_link,
                    thumbnail: params.thumbnail,
                    description: params.description,
                    category_id: params.category_id,
                    major_id: params.major_id,
                };

                let project;
                let projectDetail;
                if (existingProject) {
                    const projectId = existingProject.id;

                    // Edit the project in place, and only while it is Submitted.
                    // Deleting and recreating it would cascade to its grade, SCC
                    // review and HoP decision. The UPDATE locks the row and checks
                    // its latest committed status, so a grade committed after the
                    // reads above still blocks the edit. The new version makes
                    // grading from a page loaded before this upload fail, and since
                    // it always changes the row, an upload that changes nothing
                    // else still counts as 1 whatever the driver reports.
                    // It names the row by id for the reason given in ProjectStatus.
                    const { id: detailId } = await tx.projectDetail.findUniqueOrThrow({
                        where: { project_id: projectId },
                        select: { id: true },
                    });
                    const edited = await tx.projectDetail.updateMany({
                        where: { id: detailId, status_id: ProjectStatus.Submitted },
                        data: { ...content, version: { increment: 1 } },
                    });
                    if (edited.count === 0) {
                        throw new ServiceError("This project has already been graded, so it can't be changed.", 409);
                    }

                    // is_disable keeps whatever an admin set. created_at moves so the
                    // student's "Uploaded on" still shows the latest upload.
                    project = await tx.project.update({
                        where: { id: projectId },
                        data: {
                            lecturer_id: canonical.lecturer_id,
                            student_leader_id: params.student_leader_id,
                            created_at: new Date()
                        },
                    });
                    projectDetail = await tx.projectDetail.findUniqueOrThrow({
                        where: { project_id: projectId },
                    });
                } else {
                    // The server sets the starting state; the request can't.
                    project = await tx.project.create({
                        data: {
                            lecturer_id: canonical.lecturer_id,
                            student_leader_id: params.student_leader_id,
                            is_disable: 0
                        },
                    });

                    projectDetail = await tx.projectDetail.create({
                        data: {
                            ...content,
                            project_id: project.id,
                            semester_id: canonical.semester_id,
                            course_id: canonical.course_id,
                            class: canonical.class,
                            status_id: ProjectStatus.Submitted,
                            group: params.group
                        },
                    });
                }

                // A resubmit replaces each list just before it moves on to the
                // next table, in the order a first submit inserts them (gallery,
                // then technologies). Both then lock these tables in the same
                // order, so a resubmit can't deadlock with a first submit
                // running at the same time.
                if (existingProject) {
                    await tx.gallery.deleteMany({ where: { project_id: project.id } });
                }
                await tx.gallery.createMany({
                    data: params.gallery.map(image => ({
                        project_id: project.id,
                        image
                    }))
                });

                if (existingProject) {
                    await tx.projectTechnology.deleteMany({ where: { project_id: project.id } });
                }
                await tx.projectTechnology.createMany({
                    data: params.technology_ids.map(technology_id => ({
                        project_id: project.id,
                        technology_id
                    }))
                });

                // A first submit turns the reserved group into the project's
                // members. Names come from the user table, or from the group's
                // copy for members who haven't logged in yet.
                if (!existingProject) {
                    const users = await tx.user.findMany({
                        where: { student_id: { in: roster.map((member) => member.student_id) } },
                        select: { student_id: true, name: true, binusian_id: true }
                    });
                    const userByStudentId = new Map(users.map((user) => [user.student_id, user]));
                    await tx.projectGroup.createMany({
                        data: roster.map((member) => {
                            const user = userByStudentId.get(member.student_id);
                            return {
                                project_id: project.id,
                                student_id: member.student_id,
                                student_name: user?.name ?? member.student_name,
                                student_binusian_id: user?.binusian_id ?? member.student_binusian_id
                            };
                        })
                    });
                    // The roster read above doesn't lock the rows. If a member
                    // deleted the group since, fewer are left to delete: refuse,
                    // which rolls the upload back, rather than save someone who
                    // left the group. (Two uploads of one group don't get here:
                    // the second stops at the project_detail group key first.)
                    const removed = await tx.temporaryGroup.deleteMany({
                        where: { id: { in: roster.map((member) => member.id) } }
                    });
                    if (removed.count !== roster.length) {
                        throw new ServiceError("Your group changed while you were uploading. Check your group and upload again.", 409);
                    }
                }

                return { newProject: project, newProjectDetail: projectDetail };
            }));

            if (!submitted) {
                throw new ServiceError("You are not a member of this group.", 409);
            }
            return submitted;
        } catch (error) {
            // Only the project_detail group key means "this group already has a
            // project". Other P2002s (e.g. a duplicate technology_id) are bad
            // input and fall through to the generic 400.
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === "P2002" &&
                error.meta?.modelName === "ProjectDetail"
            ) {
                throw new ServiceError("A project already exists for this group.", 409);
            }
            throw error;
        }
    }

    /** One page of the graded, enabled projects for the public explore page, best first. */
    static async listExploreProjects(params: ExploreFilters & PageRequest) {
        const where = {
            is_disable: 0,
            ...(params.search && {
                OR: [
                    { projectDetail: { title: { contains: params.search } } },
                    { projectGroups: { some: { student_name: { contains: params.search } } } },
                    { projectGroups: { some: { student_id: { contains: params.search } } } },
                    { projectGroups: { some: { student_binusian_id: { contains: params.search } } } }
                ]
            }),
            // One object for both: a second projectDetail would replace the first.
            ...((params.categoryFilter || params.majorFilter) && {
                projectDetail: {
                    ...(params.categoryFilter && { category_id: Number(params.categoryFilter) }),
                    ...(params.majorFilter && { major_id: Number(params.majorFilter) })
                }
            }),
            ...(params.technologyFilter && {
                projectTechnologies: { some: { technology_id: Number(params.technologyFilter) } }
            }),
            assessment: { isNot: null }
        } satisfies Prisma.ProjectWhereInput;

        const [total, projects] = await Promise.all([
            prisma.project.count({ where }),
            prisma.project.findMany({
                where,
                include: {
                    ...projectWithChildren,
                    outstandingProject: true,
                    reviewedProject: true,
                    assessment: true
                },
                orderBy: [
                    { projectDetail: { status_id: 'desc' } },
                    { outstandingProject: { is_outstanding: 'desc' } },
                    { reviewedProject: { is_recommended: 'desc' } },
                    { assessment: { grade: 'desc' } },
                    { id: 'desc' }
                ],
                ...rowsOf(params)
            })
        ]);
        return { items: formatProjects(projects), total, page: params.page, pageSize: params.pageSize };
    }

    /** The project with this id, as a one-element list (empty when there is none). */
    static async getProjectDetail(id: number) {
        const projects = await prisma.project.findMany({
            where: {
                id,
                is_disable: 0,
                assessment: { isNot: null },
            },
            include: projectWithChildren
        });
        return formatProjects(projects);
    }

    /** Unfiltered project detail for Admin tools, including hidden and ungraded projects. */
    static async getAdminProjectDetail(id: number) {
        const projects = await prisma.project.findMany({
            where: { id },
            include: projectWithChildren
        });
        return formatProjects(projects);
    }

    /**
     * Hides a project (1) or shows it again (0). The request names the state it
     * wants instead of flipping the current one, so repeated or simultaneous
     * requests can't undo each other. Only Explore leaves a hidden project out:
     * its students, lecturer and reviewers still work with it, so their pages
     * keep it and mark it as hidden.
     */
    static async setProjectVisibility(projectId: number, isDisable: number) {
        if (!Number.isSafeInteger(projectId) || projectId <= 0 || (isDisable !== 0 && isDisable !== 1)) {
            throw new ServiceError("Invalid project visibility");
        }

        await prisma.project.update({
            where: { id: projectId },
            data: { is_disable: isDisable }
        });
        return "Update completed successfully!";
    }

    /**
     * A lecturer's view of one class: its projects (with grades once the class
     * is finalized), the groups still waiting to submit, and the head counts.
     */
    static async listLecturerClassProjects(params: ClassFilter, authenticatedLecturerId: string) {
        const assignment = await prisma.classTransaction.findFirst({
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

        const classExists = await prisma.class.findFirst({ where: params });

        const projects = await prisma.project.findMany({
            where: { projectDetail: params },
            include: {
                ...projectWithChildren,
                assessment: !!classExists
            }
        });
        const updatedProjects = formatProjects(projects);

        const totalStudents = await prisma.studentListTransaction.count({
            where: {
                semester_id: params.semester_id,
                course_code: params.course_id,
                class: params.class
            }
        });

        const sortedGroups = groupByNumber(await prisma.temporaryGroup.findMany({ where: params }));

        const studentsInProjectGroups = updatedProjects.reduce((sum, project) => sum + project.projectGroups.length, 0);
        const studentsInSortedGroups = sortedGroups.reduce((sum, group) => sum + group.students.length, 0);
        const countStudentSubmitted = studentsInProjectGroups + studentsInSortedGroups;

        // When the class was first finalized, which later gradings don't move.
        const finalizedAt = classExists?.finalized_at ?? null;

        return { updatedProjects, sortedGroups, totalStudents, countStudentSubmitted, finalizedAt };
    }

    /** One page of a lecturer's projects graded 4 or higher, newest first. */
    static async listLecturerGradedProjects(params: { lecturer_id: string; semester_id?: string | undefined; search?: string | undefined } & PageRequest) {
        const where = {
            ...(params.search && {
                OR: [
                    { projectDetail: { title: { contains: params.search } } },
                    { projectDetail: { course_id: { contains: params.search } } },
                    { projectDetail: { class: { contains: params.search } } }
                ]
            }),
            ...(params.semester_id && {
                projectDetail: { semester_id: params.semester_id }
            }),
            lecturer_id: params.lecturer_id,
            assessment: { grade: { gte: 4 } }
        } satisfies Prisma.ProjectWhereInput;

        const [total, projects] = await Promise.all([
            prisma.project.count({ where }),
            prisma.project.findMany({
                where,
                include: {
                    ...projectWithChildren,
                    assessment: true
                },
                orderBy: { id: "desc" },
                ...rowsOf(params)
            })
        ]);
        return { items: formatProjects(projects), total, page: params.page, pageSize: params.pageSize };
    }

    /** A student's project in one class (graded once the class is finalized), plus the class's details. */
    static async listStudentClassProjects(params: ClassFilter & { student_id: string }) {
        const classFilter = {
            semester_id: params.semester_id,
            course_id: params.course_id,
            class: params.class
        };
        const classExists = await prisma.class.findFirst({ where: classFilter });

        const projects = await prisma.project.findMany({
            where: {
                projectDetail: classFilter,
                projectGroups: { some: { student_id: params.student_id } }
            },
            include: {
                ...projectWithChildren,
                assessment: !!classExists
            }
        });
        const updatedProjects = formatProjects(projects);

        const classTransactions = await prisma.classTransaction.findFirst({
            where: {
                semester_id: params.semester_id,
                course_code: params.course_id,
                class: params.class
            }
        });

        return { updatedProjects, classTransactions };
    }

    /** Every project the student is a member of, newest first. */
    static async listStudentProjects(studentId: string) {
        const projects = await prisma.project.findMany({
            where: { projectGroups: { some: { student_id: studentId } } },
            include: {
                ...projectWithChildren,
                assessment: true
            },
            orderBy: { created_at: "desc" }
        });
        return formatProjects(projects);
    }
}
