"use client";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export interface RemovalScope {
  semester_id?: string | undefined;
  import_batch_id?: string | undefined;
}

export type RemovalPreviewResult =
  | {
      success: true;
      matchingCount: number;
      snapshotToken?: string | undefined;
      roleCounts?: Record<string, number> | undefined;
      excludedPrivilegedCounts?: Record<string, number> | undefined;
    }
  | { success: false; message: string };

export type RemovalBackupResult =
  | {
      success: true;
      matchingCount?: number | undefined;
      snapshotToken?: string | undefined;
      roleCounts?: Record<string, number> | undefined;
      excludedPrivilegedCounts?: Record<string, number> | undefined;
    }
  | { success: false; message: string };

export type RemovalDeleteResult =
  | { success: true; deletedCount: number }
  | { success: false; message: string };

interface ScopedRemovalDialogProps {
  title: string;
  description: string;
  allowSemester?: boolean;
  availableSemesters?: string[] | undefined;
  availableBatches?: string[] | undefined;
  defaultBatchId?: string | undefined;
  backupNote?: string | undefined;
  onPreviewCount: (scope: RemovalScope) => Promise<RemovalPreviewResult>;
  onConfirmDelete: (
    scope: RemovalScope,
    expectedCount: number,
    expectedSnapshotToken?: string,
  ) => Promise<RemovalDeleteResult>;
  onDownloadBackup?:
    | ((scope: RemovalScope) => Promise<RemovalBackupResult>)
    | undefined;
  onClose: () => void;
  onDeleted: (deletedCount: number) => void;
  restoreFocusRef?: { current: HTMLElement | null } | undefined;
}

const formatRoleCounts = (counts?: Record<string, number>): string => {
  if (!counts) return "";
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([role, count]) => `${role}: ${count}`)
    .join(", ");
};

function ScopedRemovalDialog({
  title,
  description,
  allowSemester = false,
  availableSemesters = [],
  availableBatches = [],
  defaultBatchId = "",
  backupNote,
  onPreviewCount,
  onConfirmDelete,
  onDownloadBackup,
  onClose,
  onDeleted,
  restoreFocusRef,
}: ScopedRemovalDialogProps) {
  const [semesterId, setSemesterId] = useState("");
  const [importBatchId, setImportBatchId] = useState(defaultBatchId);
  const [batchAutoPrefilled, setBatchAutoPrefilled] = useState(
    Boolean(defaultBatchId),
  );
  const [matchingCount, setMatchingCount] = useState<number | null>(null);
  const [snapshotToken, setSnapshotToken] = useState<string | undefined>(
    undefined,
  );
  const [roleCounts, setRoleCounts] = useState<
    Record<string, number> | undefined
  >(undefined);
  const [excludedPrivilegedCounts, setExcludedPrivilegedCounts] = useState<
    Record<string, number> | undefined
  >(undefined);
  const [busyAction, setBusyAction] = useState<
    null | "checking" | "downloading" | "deleting"
  >(null);
  const [error, setError] = useState<string | null>(null);

  const busy = busyAction !== null;

  const resolvedBackupNote =
    backupNote ??
    (allowSemester
      ? "Saved as a UTF-8 CSV audit record (contains database semester IDs instead of term codes, so it cannot be re-imported directly as a template)."
      : "Saved as a UTF-8 CSV audit record (omits passwords, so it cannot be re-imported directly as a template).");

  const buildScope = (): RemovalScope => ({
    ...(allowSemester && semesterId.trim()
      ? { semester_id: semesterId.trim() }
      : {}),
    ...(importBatchId.trim()
      ? { import_batch_id: importBatchId.trim() }
      : {}),
  });

  const hasScope = Boolean(
    (allowSemester && semesterId.trim()) || importBatchId.trim(),
  );

  const resetPreview = () => {
    setMatchingCount(null);
    setSnapshotToken(undefined);
    setRoleCounts(undefined);
    setExcludedPrivilegedCounts(undefined);
    setError(null);
  };

  const handleCheckCount = async () => {
    if (!hasScope) {
      setError(
        allowSemester
          ? "Enter a semester ID or import batch ID first."
          : "Enter an import batch ID first.",
      );
      return;
    }
    setBusyAction("checking");
    resetPreview();
    const result = await onPreviewCount(buildScope());
    setBusyAction(null);
    if (result.success) {
      setMatchingCount(result.matchingCount);
      setSnapshotToken(result.snapshotToken);
      setRoleCounts(result.roleCounts);
      setExcludedPrivilegedCounts(result.excludedPrivilegedCounts);
    } else {
      setError(result.message);
    }
  };

  const handleDownloadBackup = async () => {
    if (!onDownloadBackup || matchingCount === null || matchingCount <= 0) {
      return;
    }
    setBusyAction("downloading");
    setError(null);
    const result = await onDownloadBackup(buildScope());
    setBusyAction(null);
    if (result.success) {
      if (typeof result.matchingCount === "number") {
        setMatchingCount(result.matchingCount);
      }
      if (result.snapshotToken !== undefined) {
        setSnapshotToken(result.snapshotToken);
      }
      if (result.roleCounts !== undefined) {
        setRoleCounts(result.roleCounts);
      }
      if (result.excludedPrivilegedCounts !== undefined) {
        setExcludedPrivilegedCounts(result.excludedPrivilegedCounts);
      }
    } else {
      setError(result.message);
    }
  };

  const handleConfirmDelete = async () => {
    if (matchingCount === null || matchingCount <= 0) return;
    setBusyAction("deleting");
    setError(null);
    const result = await onConfirmDelete(
      buildScope(),
      matchingCount,
      snapshotToken,
    );
    setBusyAction(null);
    if (result.success) {
      onDeleted(result.deletedCount);
      onClose();
    } else {
      // If the count or matched row set changed (e.g. 409) or the request failed,
      // require a fresh count check before trying again.
      setMatchingCount(null);
      setSnapshotToken(undefined);
      setRoleCounts(undefined);
      setExcludedPrivilegedCounts(undefined);
      setError(result.message);
    }
  };

  const activeScopeParts: string[] = [];
  if (allowSemester && semesterId.trim()) {
    activeScopeParts.push(`Semester "${semesterId.trim()}"`);
  }
  if (importBatchId.trim()) {
    activeScopeParts.push(`Import batch "${importBatchId.trim()}"`);
  }
  const roleSummary = formatRoleCounts(roleCounts);
  const excludedPrivilegedSummary = formatRoleCounts(excludedPrivilegedCounts);

  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-w-[32rem] max-h-[90vh] overflow-y-auto"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (restoreFocusRef?.current) {
            event.preventDefault();
            restoreFocusRef.current.focus();
          }
        }}
      >
        <DialogTitle className="text-xl font-medium">{title}</DialogTitle>
        <DialogDescription className="text-sm text-gray-600">
          {description}
        </DialogDescription>

        <div className="flex flex-col gap-3">
          {allowSemester && (
            <div className="flex flex-col gap-1">
              <label
                htmlFor="removal_semester_id"
                className="text-sm font-medium text-gray-900"
              >
                Semester ID
              </label>
              <input
                id="removal_semester_id"
                type="text"
                list="available_semesters"
                value={semesterId}
                disabled={busy}
                placeholder="e.g. semester ID from loaded rows"
                onChange={(event) => {
                  const nextSemester = event.target.value;
                  setSemesterId(nextSemester);
                  if (batchAutoPrefilled && nextSemester.trim()) {
                    setImportBatchId("");
                    setBatchAutoPrefilled(false);
                  }
                  resetPreview();
                }}
                className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
              />
              {availableSemesters.length > 0 && (
                <datalist id="available_semesters">
                  {availableSemesters.map((semester) => (
                    <option key={semester} value={semester} />
                  ))}
                </datalist>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label
              htmlFor="removal_batch_id"
              className="text-sm font-medium text-gray-900"
            >
              Import Batch ID{allowSemester ? " (optional if semester set)" : ""}
            </label>
            <input
              id="removal_batch_id"
              type="text"
              list="available_batches"
              value={importBatchId}
              disabled={busy}
              placeholder="UUID recorded when the CSV was imported"
              onChange={(event) => {
                setImportBatchId(event.target.value);
                setBatchAutoPrefilled(false);
                resetPreview();
              }}
              className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
            />
            {availableBatches.length > 0 && (
              <datalist id="available_batches">
                {availableBatches.map((batch) => (
                  <option key={batch} value={batch} />
                ))}
              </datalist>
            )}
          </div>
        </div>

        {matchingCount !== null && (
          <div
            role="status"
            className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 flex flex-col gap-2"
          >
            {activeScopeParts.length > 0 && (
              <p className="text-xs text-amber-800">
                Active filter: {activeScopeParts.join(" + ")}
              </p>
            )}
            <p>
              {matchingCount === 0
                ? "No removable rows match this scope."
                : `Found ${matchingCount} matching row${matchingCount === 1 ? "" : "s"} to remove.`}
            </p>
            {roleSummary && (
              <p className="text-xs text-amber-900">
                Role breakdown: {roleSummary}.
              </p>
            )}
            {excludedPrivilegedSummary && (
              <p className="text-xs text-amber-900">
                Protected privileged accounts excluded from bulk removal:{" "}
                {excludedPrivilegedSummary}.
              </p>
            )}
            {matchingCount > 0 && onDownloadBackup && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  className="self-start text-primary-binus underline text-xs disabled:opacity-50"
                  onClick={() => void handleDownloadBackup()}
                >
                  {busyAction === "downloading"
                    ? "Downloading backup..."
                    : `Download CSV backup before deleting (${matchingCount} row${matchingCount === 1 ? "" : "s"})`}
                </button>
                <p className="text-xs text-amber-800">{resolvedBackupNote}</p>
              </>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2 justify-end mt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-4 py-2 rounded border text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !hasScope}
            onClick={() => void handleCheckCount()}
            className="px-4 py-2 rounded border border-primary-binus text-primary-binus hover:bg-blue-50 disabled:opacity-50"
          >
            {busyAction === "checking" ? "Checking..." : "Check count"}
          </button>
          {matchingCount !== null && matchingCount > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConfirmDelete()}
              className="px-4 py-2 rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {busyAction === "deleting"
                ? "Deleting..."
                : `Confirm delete (${matchingCount})`}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default ScopedRemovalDialog;
