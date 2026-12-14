import { prisma } from "../../prisma/client.js";
import { Prisma } from "../../prisma/generated/prisma/client.js";
import { ServiceError } from "../../utils/response/response.js";
import StudentService, { findRepeatedIds, idKey, type ClassRef, type StudentIdentity } from "../student/studentService.js";
// Attempts at the allocate-and-insert transaction before giving up with 409.
const CREATE_GROUP_ATTEMPTS = 5;
/**
 * Next group number in a class: one past the highest of the class's counter,
 * its waiting groups and its submitted projects. The counter covers groups that
 * were deleted; the other two cover rows saved before the counter existed.
 */
export function nextGroupNumber(...highest: (number | null | undefined)[]) {
    return Math.max(0, ...highest.map((value) => value ?? 0)) + 1;
}
// How long a transaction may wait for a pool connection before Prisma gives up (P2028).
const CREATE_GROUP_MAX_WAIT_MS = 10_000;
// P2034: the transaction deadlocked or hit a write conflict, e.g. with a
// project submission in the same class.
// P2002: temporary_group_student_key rejected a member another request saved first.
// Both mean a concurrent write won; a fresh attempt sees its rows.
const isLostRace = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002");
// No pool connection freed up in time. Retrying would only queue again, so
// give up with 409. Prisma reports this as P2028 when a transaction can't
// start within maxWait. A single query that can't get a connection fails in
// the mariadb driver with error 45028, which Prisma wraps as P2010 (raw
// queries) or P2039 (other queries).
const POOL_TIMEOUT_DRIVER_CODE = "45028";
export const isPoolTimeout = (error: unknown) => {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (error.code === "P2028") return true;
    const driverError = (error.meta as { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined)
        ?.driverAdapterError;
    return String(driverError?.cause?.originalCode) === POOL_TIMEOUT_DRIVER_CODE;
};
const busyError = () => new ServiceError("Another group is being created. Please try again.", 409);

// How long a request waits for its class's turn in this process (see withClassTurn).
const CLASS_TURN_WAIT_MS = 10_000;
// The tail of each class's queue of group requests in this process.
const classQueues = new Map<string, Promise<void>>();
// Same comparison as the database collation: case and trailing spaces ignored.
const classKey = (classRef: ClassRef) =>
    JSON.stringify([classRef.semester_id, classRef.course_id, classRef.class].map((value) => value.toLowerCase().trimEnd()));

/**
 * Runs `run` once every earlier request for the same class in this process has
 * finished, or throws the 409 if that takes longer than `waitMs`.
 *
 * The counter row lock is what keeps numbers correct, across processes too.
 * This queue only stops one class's waiting requests from holding database
 * connections: without it, each waiting request holds a pool connection while
 * it waits for the lock, so a stalled class could take the whole pool and make
 * every other request in the app fail.
 */
export async function withClassTurn<T>(key: string, waitMs: number, run: () => Promise<T>): Promise<T> {
    const previous = classQueues.get(key) ?? Promise.resolve();
    let finish!: () => void;
    const current = new Promise<void>((resolve) => { finish = resolve; });
    // The next request waits for this one and, through `previous`, for every
    // one before it, even if this one gives up early.
    const tail = previous.then(() => current);
    classQueues.set(key, tail);
    // Forget the class only once everything queued so far has finished, not
    // when this request gives up: a slow request ahead may still be running.
    void tail.then(() => {
        if (classQueues.get(key) === tail) classQueues.delete(key);
    });
    let timer: NodeJS.Timeout | undefined;
    try {
        const myTurn = await Promise.race([
            previous.then(() => true),
            new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), waitMs); }),
        ]);
        if (!myTurn) throw busyError();
        return await run();
    } finally {
        clearTimeout(timer);
        finish();
    }
}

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
        // before taking the locks below (and their retries).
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

        try {
            return await withClassTurn(classKey(classRef), CLASS_TURN_WAIT_MS, () =>
                GroupService.allocateGroup(whereCondition, members, studentIds));
        } catch (error) {
            if (isPoolTimeout(error)) throw busyError();
            throw error;
        }
    }

    /** Takes the class's next group number and saves the members under it. */
    private static async allocateGroup(
        whereCondition: ClassRef,
        members: StudentIdentity[],
        studentIds: string[],
    ) {
        // The class's counter row has to exist before it can be locked. Check
        // with a plain read, which doesn't wait for the row's lock, and insert
        // only when it's missing. An upsert on an existing row would wait for
        // whichever request holds the class, outside the transaction and its
        // maxWait. ON DUPLICATE KEY lets the class's first requests race here
        // harmlessly but, unlike INSERT IGNORE, still fails on any other error
        // (such as a value too long for its column).
        const counterRow = await prisma.classGroupCounter.findUnique({
            where: { class_group_counter_class_key: whereCondition },
            select: { id: true },
        });
        if (!counterRow) {
            await prisma.$executeRaw`
                INSERT INTO class_group_counter (semester_id, course_id, class)
                VALUES (${whereCondition.semester_id}, ${whereCondition.course_id}, ${whereCondition.class})
                ON DUPLICATE KEY UPDATE last_group = last_group`;
        }

        for (let attempt = 1; ; attempt++) {
            try {
                const insertedGroups = await prisma.$transaction(async (tx) => {
                    // Lock the counter first. Other requests for this class wait
                    // here until this one commits, then see its rows, so they
                    // queue instead of deadlocking and can't take the same number.
                    const [counter] = await tx.$queryRaw<{ last_group: number }[]>`
                        SELECT last_group FROM class_group_counter
                        WHERE semester_id = ${whereCondition.semester_id}
                          AND course_id = ${whereCondition.course_id}
                          AND class = ${whereCondition.class}
                        FOR UPDATE`;
                    if (!counter) throw new Error("Missing class_group_counter row");

                    // Keep these two reads in this order. Project submission
                    // doesn't take the counter lock; it moves members from
                    // temporary_group into a project in one commit. Under Read
                    // Committed each read sees the latest commit, so reading
                    // temporary_group first means a submission committing in
                    // between leaves the member visible in one read or the
                    // other. Read project first and a member could be in
                    // neither, and so end up in a project and a new group.
                    const existingMember = await tx.temporaryGroup.findFirst({
                        where: { ...whereCondition, student_id: { in: studentIds } },
                        select: { id: true }
                    });
                    if (existingMember) return null;
                    const existingProject = await tx.project.findFirst({
                        where: {
                            projectDetail: whereCondition,
                            projectGroups: { some: { student_id: { in: studentIds } } }
                        },
                        select: { id: true }
                    });
                    if (existingProject) return null;

                    const [temporaryMax, projectMax] = await Promise.all([
                        tx.temporaryGroup.aggregate({ where: whereCondition, _max: { group: true } }),
                        tx.projectDetail.aggregate({ where: whereCondition, _max: { group: true } })
                    ]);
                    const group = nextGroupNumber(
                        Number(counter.last_group), temporaryMax._max.group, projectMax._max.group
                    );
                    await tx.classGroupCounter.update({
                        where: { class_group_counter_class_key: whereCondition },
                        data: { last_group: group }
                    });

                    return Promise.all(members.map((member) => tx.temporaryGroup.create({
                        data: { ...whereCondition, group, ...member }
                    })));
                    // Read Committed: the counter lock already orders requests
                    // in a class, and each read after it sees every earlier
                    // commit. Serializable would add gap locks that reach into
                    // neighbouring classes and deadlock their requests.
                    // maxWait: in a burst, requests queue for a pool connection
                    // longer than Prisma's 2 s default (P2028, handled below).
                }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: CREATE_GROUP_MAX_WAIT_MS });

                if (!insertedGroups) {
                    throw new ServiceError("One Of The Group Members Has Already Created A Group");
                }
                return insertedGroups;
            } catch (error) {
                // Retry from a fresh snapshot: if a member was taken, the
                // membership check above now rejects the request with 400.
                if (isLostRace(error)) {
                    if (attempt < CREATE_GROUP_ATTEMPTS) continue;
                    throw busyError();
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
