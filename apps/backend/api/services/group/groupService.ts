import { prisma } from "../../prisma/client.js";
import { Prisma } from "../../prisma/generated/prisma/client.js";
import { ServiceError } from "../../utils/response/response.js";
import StudentService, { findRepeatedIds, idKey, type ClassRef } from "../student/studentService.js";
// Attempts at the allocate-and-insert transaction before giving up with 409.
const CREATE_GROUP_ATTEMPTS = 5;
/** Next group number in a class: one past the highest number used by a waiting group or a submitted project. */
export function nextGroupNumber(temporaryMax: number | null, projectMax: number | null) {
    return Math.max(temporaryMax ?? 0, projectMax ?? 0) + 1;
}
// P2034: a serializable transaction deadlocked or hit a write conflict.
// P2002: temporary_group_student_key rejected a member another request saved first.
// Both mean a concurrent group creation won; a fresh attempt sees its rows.
const isLostRace = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002");

/** Rows of a class's temporary groups, bucketed by group number in ascending order. */
export function groupByNumber<T extends { group: number }>(rows: T[]) {
    const byGroup = rows.reduce<Record<string, T[]>>((acc, current) => {
        const list = acc[current.group] ?? [];
        list.push(current);
        acc[current.group] = list;
        return acc;
    }, {});

    return Object.keys(byGroup)
        .sort((a, b) => Number(a) - Number(b))
        .map((group) => ({
            group: Number(group),
            students: byGroup[group] ?? []
        }));
}

export default class GroupService {
    /**
     * Reserves the next group number in a class (see nextGroupNumber) for the
     * given students. Every member must be listed once, be on the class roster
     * and be in no other group or project for this class.
     */
    static async createGroup(classRef: ClassRef, requestedIds: string[]) {
        const repeated = findRepeatedIds(requestedIds);
        if (repeated.length > 0) {
            throw new ServiceError(`Listed more than once: ${repeated.join(", ")}`);
        }
        // Check the members against the class roster and read their names
        // before taking the serializable locks below (and their retries).
        const { members, notEnrolled } = await StudentService.resolveClassMembers(classRef, requestedIds);
        if (notEnrolled.length > 0) {
            throw new ServiceError(`Not enrolled in this class: ${notEnrolled.join(", ")}`);
        }
        if (members.length === 0) {
            throw new ServiceError("Choose at least one group member");
        }
        const studentIds = members.map((member) => member.student_id);
        const whereCondition = {
            semester_id: classRef.semester_id,
            course_id: classRef.course_id,
            class: classRef.class
        };

        for (let attempt = 1; ; attempt++) {
            try {
                const insertedGroups = await prisma.$transaction(async (tx) => {
                    const [existingMember, existingProject] = await Promise.all([
                        tx.temporaryGroup.findFirst({
                            where: { ...whereCondition, student_id: { in: studentIds } },
                            select: { id: true }
                        }),
                        tx.project.findFirst({
                            where: {
                                projectDetail: whereCondition,
                                projectGroups: { some: { student_id: { in: studentIds } } }
                            },
                            select: { id: true }
                        })
                    ]);
                    if (existingMember || existingProject) return null;

                    // Serializable makes these reads share-lock the class's
                    // range, so two requests can't both take the same number:
                    // one of them deadlocks (P2034) and retries.
                    const [temporaryMax, projectMax] = await Promise.all([
                        tx.temporaryGroup.aggregate({ where: whereCondition, _max: { group: true } }),
                        tx.projectDetail.aggregate({ where: whereCondition, _max: { group: true } })
                    ]);
                    const group = nextGroupNumber(temporaryMax._max.group, projectMax._max.group);

                    return Promise.all(members.map((member) => tx.temporaryGroup.create({
                        data: { ...whereCondition, group, ...member }
                    })));
                }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

                if (!insertedGroups) {
                    throw new ServiceError("One Of The Group Members Has Already Created A Group");
                }
                return insertedGroups;
            } catch (error) {
                // Retry from a fresh snapshot: if a member was taken, the
                // membership check above now rejects the request with 400.
                if (isLostRace(error)) {
                    if (attempt < CREATE_GROUP_ATTEMPTS) continue;
                    throw new ServiceError("Another group is being created. Please try again.", 409);
                }
                throw error;
            }
        }
    }

    /** All members of the group the student belongs to in this class, or [] when they have none. */
    static async getStudentGroup(classRef: ClassRef, studentId: string) {
        const currentStudentGroup = await prisma.temporaryGroup.findFirst({
            where: { ...classRef, student_id: studentId }
        });
        if (!currentStudentGroup) {
            return [];
        }

        return prisma.temporaryGroup.findMany({
            where: { ...classRef, group: currentStudentGroup.group }
        });
    }

    static deleteGroup(classRef: ClassRef, group: number, studentId?: string, lecturerId?: string) {
        if (studentId !== undefined) {
            return prisma.$transaction(async (tx) => {
                const members = await tx.temporaryGroup.findMany({
                    where: { ...classRef, group },
                    select: { id: true, student_id: true },
                });
                if (!members.some((member) => idKey(member.student_id) === idKey(studentId))) {
                    throw new ServiceError("You can only delete your own group", 403);
                }
                return tx.temporaryGroup.deleteMany({
                    where: { id: { in: members.map((member) => member.id) } },
                });
            });
        }
        if (lecturerId !== undefined) {
            return prisma.$transaction(async (tx) => {
                const assignment = await tx.classTransaction.findFirst({
                    where: {
                        semester_id: classRef.semester_id,
                        course_code: classRef.course_id,
                        class: classRef.class,
                        lecturer_code: lecturerId,
                    },
                    select: { id: true },
                });
                if (!assignment) {
                    throw new ServiceError("You are not assigned to this class", 403);
                }
                return tx.temporaryGroup.deleteMany({
                    where: { ...classRef, group },
                });
            });
        }
        throw new ServiceError("Unauthorized", 401);
    }
}
