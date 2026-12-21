import { createHash } from "node:crypto";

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
