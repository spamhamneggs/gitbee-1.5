import { defaultResponse } from "../../models/generic/response.js";
import type { APIResponse } from "../../models/generic/response.js";
import { getErrors } from "../../utils/response/response.js";
import { prisma } from "../../prisma/client.js";
import { externalApi } from "../../utils/http/externalApi.js";

/**
 * Semesters change twice a year, so one Bluejack answer serves every request
 * for an hour. The longest a new semester can lag behind Bluejack is this long.
 */
export const SEMESTER_CACHE_TTL_MS = 60 * 60 * 1000;

/**
 * A semester answer. `fromCache`: it came from the cache rather than a Bluejack
 * call made for it. `usable`: it has the fields callers read, or is a valid
 * empty local answer, rather than a failure or an odd upstream answer.
 */
export type SemesterResult = APIResponse & { fromCache: boolean; usable: boolean };

interface CacheEntry {
    expiresAt: number;
    response: APIResponse;
}

// Keyed by full URL. Only answers that callers can use are kept: a failure, or
// an odd answer such as a proxy's HTML page or an empty list, is passed on
// once (as before caching) and the next request asks Bluejack again. A cached
// answer stays in place while a refresh runs, and only a usable answer
// replaces it. After the hour it is used only while calls to Bluejack fail:
// the next answer Bluejack sends replaces it, or drops it if not usable.
const cache = new Map<string, CacheEntry>();
// At most one Bluejack call per URL at a time; everyone who needs it shares it.
const inFlight = new Map<string, Promise<APIResponse>>();
// Bumped by clearCache, so a call that was already running can't refill the cache.
let generation = 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
const isFilled = (value: unknown) => typeof value === "string" && value.trim() !== "";

// The fields the callers read. The list spells the id SemesterID (the CSV
// roster imports and the semester menu use it with Description); the active semester
// spells it SemesterId (the dashboards use it, and the menu shows Description).
const isSemesterList = (value: unknown) =>
    Array.isArray(value) && value.length > 0 &&
    value.every((item) => isRecord(item) && isFilled(item.SemesterID) && isFilled(item.Description));
const isActiveSemester = (value: unknown) =>
    isRecord(value) && isFilled(value.SemesterId) && isFilled(value.Description);

async function fetchFromBluejack(url: string): Promise<APIResponse> {
    try {
        const res = await externalApi().get(url);
        return {
            message: "successful",
            status: true,
            data: res.data,
        };
    } catch (error) {
        return {
            ...defaultResponse,
            errors: getErrors(error),
            data: null,
        };
    }
}

function refresh(url: string, isUsable: (data: unknown) => boolean): Promise<APIResponse> {
    let pending = inFlight.get(url);
    if (!pending) {
        const startedIn = generation;
        pending = fetchFromBluejack(url)
            .then((result) => {
                if (startedIn === generation && result.status === true) {
                    const cached = cache.get(url);
                    if (isUsable(result.data)) {
                        cache.set(url, { expiresAt: Date.now() + SEMESTER_CACHE_TTL_MS, response: result });
                    } else if (cached && cached.expiresAt <= Date.now()) {
                        // Bluejack has moved on from the hour-old answer, so a
                        // later outage mustn't bring it back.
                        cache.delete(url);
                    }
                }
                return result;
            })
            .finally(() => {
                if (inFlight.get(url) === pending) inFlight.delete(url);
            });
        inFlight.set(url, pending);
    }
    return pending;
}

async function getSemesters(path: string, isUsable: (data: unknown) => boolean, fresh = false): Promise<SemesterResult> {
    if (!process.env.BLUEJACK_API?.trim()) {
        try {
            const [classes, enrolments] = await Promise.all([
                prisma.classTransaction.findMany({ distinct: ["semester_id"], select: { semester_id: true } }),
                prisma.studentListTransaction.findMany({ distinct: ["semester_id"], select: { semester_id: true } })
            ]);
            const semesters = [...new Set([...classes, ...enrolments].map(row => row.semester_id))]
                .filter(id => id.trim() !== "")
                .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
                .map(id => ({ SemesterID: id, Description: `Semester ${id}` }));
            const latest = semesters.at(-1);
            const data = path === "Semester/Active"
                ? latest ? { SemesterId: latest.SemesterID, Description: latest.Description } : null
                : semesters;
            return { message: "successful", status: true, data, fromCache: false, usable: true };
        } catch (error) {
            return { ...defaultResponse, errors: getErrors(error), data: null, fromCache: false, usable: false };
        }
    }
    const url = `${process.env.BLUEJACK_API}${path}`;
    const cached = cache.get(url);
    if (!fresh && cached && cached.expiresAt > Date.now()) {
        return { ...cached.response, fromCache: true, usable: true };
    }
    const result = await refresh(url, isUsable);
    if (result.status === true) {
        // Bluejack answered: pass that on, usable or not, as before caching.
        return { ...result, fromCache: false, usable: isUsable(result.data) };
    }
    // The call failed. An hour-old answer still beats an error, except for a
    // fresh lookup, whose caller needs to know.
    const stale = cache.get(url);
    if (!fresh && stale) {
        return { ...stale.response, fromCache: true, usable: true };
    }
    return { ...result, fromCache: false, usable: false };
}

export default class SemesterService {
    /**
     * Every semester. `fresh` skips the cache (and refreshes it if Bluejack's
     * answer is usable), and returns Bluejack's failure rather than the cached list.
     */
    static getAllSemesterData(options: { fresh?: boolean } = {}): Promise<SemesterResult> {
        return getSemesters("Semester/GetSemestersWithActiveDate", isSemesterList, options.fresh);
    }

    static getCurrentSemesterData(): Promise<SemesterResult> {
        return getSemesters("Semester/Active", isActiveSemester);
    }

    /** Forgets every cached semester response (tests, or after Bluejack changes). */
    static clearCache() {
        generation += 1;
        cache.clear();
        inFlight.clear();
    }
}
