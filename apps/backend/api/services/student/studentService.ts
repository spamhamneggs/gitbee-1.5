import { prisma } from "../../prisma/client.js";

export interface ClassRef {
    semester_id: string;
    course_id: string;
    class: string;
}

/**
 * The longest semester, course and class that temporary_group,
 * class_group_counter and project_detail hold. The roster and the class
 * records allow longer values (150, 50 and 50 characters).
 */
export const CLASS_REF_MAX = { semester_id: 100, course_id: 50, class: 20 } as const;

/**
 * The class as `stored` spells it (the roster or the class record), except
 * that a value too long for CLASS_REF_MAX keeps the request's spelling. The
 * database matches the two ignoring case, accents and characters such as
 * zero-width spaces, so a stored spelling can be longer than the request's,
 * which the handlers limit. Lengths count code points, as the columns and
 * Zod's limits do, so an emoji counts once.
 */
export function storableClassRef(stored: ClassRef, requested: ClassRef): ClassRef {
    const fitting = (key: keyof ClassRef) =>
        [...stored[key]].length <= CLASS_REF_MAX[key] ? stored[key] : requested[key];
    return { semester_id: fitting("semester_id"), course_id: fitting("course_id"), class: fitting("class") };
}

export interface StudentIdentity {
    student_id: string;
    student_name: string;
    student_binusian_id: string;
}

interface UserIdentity {
    name: string;
    binusian_id: string | null;
}

// MySQL's utf8mb4_unicode_ci matches IDs ignoring case and trailing spaces, so
// in-memory comparisons have to as well, or a row MySQL returned would look
// missing. Use this wherever two student IDs from different tables are compared.
export const idKey = (studentId: string) => studentId.trim().toLowerCase();

const firstFilled = (...values: (string | null | undefined)[]) =>
    values.find((value): value is string => typeof value === "string" && value.trim() !== "");

/** Trims the IDs, drops blank entries (an unused member slot) and repeats, keeping the first spelling. */
export function normalizeStudentIds(studentIds: string[]): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of studentIds) {
        const studentId = raw.trim();
        if (!studentId || seen.has(idKey(studentId))) continue;
        seen.add(idKey(studentId));
        result.push(studentId);
    }
    return result;
}

/** IDs (trimmed, first spelling) that appear more than once, ignoring case and blank entries. */
export function findRepeatedIds(studentIds: string[]): string[] {
    const counts = new Map<string, { studentId: string; count: number }>();
    for (const raw of studentIds) {
        const studentId = raw.trim();
        if (!studentId) continue;
        const entry = counts.get(idKey(studentId)) ?? { studentId, count: 0 };
        entry.count++;
        counts.set(idKey(studentId), entry);
    }
    return [...counts.values()].filter((entry) => entry.count > 1).map((entry) => entry.studentId);
}
/**
 * The name and Binusian ID stored for a group member: the student's user row
 * first, then the name on the class roster, then the NIM itself, so a member is
 * never saved with an empty name.
 */
export function toStudentIdentity(
    studentId: string,
    user: UserIdentity | undefined,
    rosterName: string | undefined
): StudentIdentity {
    return {
        student_id: studentId,
        student_name: firstFilled(user?.name, rosterName) ?? studentId,
        student_binusian_id: firstFilled(user?.binusian_id) ?? studentId,
    };
}

export default class StudentService {
    /**
     * Checks the IDs against the class roster (student_list_transaction) and
     * resolves each enrolled member's name from the user table.
     * `notEnrolled` lists the IDs that are not on this class's roster.
     * `rosterClass` is the class as the roster spells it, from the first
     * enrolled member's row, or undefined when nobody listed is enrolled.
     */
    static async resolveClassMembers(classRef: ClassRef, studentIds: string[]) {
        const ids = normalizeStudentIds(studentIds);
        let rosterClass: ClassRef | undefined;
        if (ids.length === 0) {
            return { members: [] as StudentIdentity[], notEnrolled: [] as string[], rosterClass };
        }

        const [rosterRows, users] = await Promise.all([
            prisma.studentListTransaction.findMany({
                where: {
                    semester_id: classRef.semester_id,
                    course_code: classRef.course_id,
                    class: classRef.class,
                    student_id: { in: ids },
                },
                select: { student_id: true, student_name: true, semester_id: true, course_code: true, class: true },
            }),
            prisma.user.findMany({
                where: { student_id: { in: ids } },
                select: { student_id: true, name: true, binusian_id: true },
            }),
        ]);

        const rosterById = new Map(rosterRows.map((row) => [idKey(row.student_id), row]));
        const userById = new Map(
            users.flatMap((user) => (user.student_id ? [[idKey(user.student_id), user] as const] : []))
        );

        const members: StudentIdentity[] = [];
        const notEnrolled: string[] = [];
        for (const studentId of ids) {
            const rosterRow = rosterById.get(idKey(studentId));
            if (!rosterRow) {
                notEnrolled.push(studentId);
                continue;
            }
            // The query matched the class ignoring case, accents and width
            // (the column collation), so the request may spell it differently.
            rosterClass ??= { semester_id: rosterRow.semester_id, course_id: rosterRow.course_code, class: rosterRow.class };
            // Save the ID as it was requested (trimmed), not the roster's spelling.
            // Existing roster rows can carry stray whitespace from earlier imports,
            // and project submission compares the saved ID with the signed-in
            // student's NIM exactly; the requested ID is that NIM.
            members.push(toStudentIdentity(studentId, userById.get(idKey(studentId)), rosterRow.student_name));
        }
        return { members, notEnrolled, rosterClass };
    }
}
