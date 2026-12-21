import { createHash } from "node:crypto";

/**
 * Maximum primary keys per `id IN (...)` delete statement so large semester-wide
 * removals stay well below MySQL's 65,535 prepared-statement parameter limit.
 */
export const DELETE_ID_CHUNK_SIZE = 5_000;

/**
 * Deterministic fingerprint of the sorted primary keys matched by a scoped
 * removal preview. Sending this token back on confirm catches ABA swaps
 * (e.g. one row deleted and another inserted between preview and confirm)
 * where the row count alone would still match.
 */
export function computeRemovalSnapshotToken(ids: readonly number[]): string {
    const sorted = [...ids].sort((left, right) => left - right);
    return createHash("sha256").update(sorted.join(",")).digest("hex");
}

/**
 * Deletes matched primary keys in bounded `IN (...)` chunks inside an active
 * transaction and returns the total number of rows removed across all chunks.
 */
export async function deleteByIdChunks(
    ids: readonly number[],
    deleteChunk: (idChunk: number[]) => Promise<{ count: number }>,
    chunkSize = DELETE_ID_CHUNK_SIZE
): Promise<number> {
    let deletedCount = 0;
    for (let start = 0; start < ids.length; start += chunkSize) {
        const chunk = ids.slice(start, start + chunkSize);
        const { count } = await deleteChunk(chunk);
        deletedCount += count;
    }
    return deletedCount;
}
