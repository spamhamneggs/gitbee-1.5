import ScopedRemovalDialog, {
  type RemovalBackupResult,
  type RemovalDeleteResult,
  type RemovalPreviewResult,
  type RemovalScope,
} from "@/app/components/csv-import/ScopedRemovalDialog";
import { deleteImportedUsers } from "@/app/(pages)/(admin)/manage-users/actions";

interface PopUpConfirmationProps {
  setOpenPopUpConfirmation: (value: boolean) => void;
  onDeleted: (deletedCount: number) => void;
  availableBatches: string[];
  defaultBatchId?: string;
  onDownloadBackup?: (
    scope: RemovalScope,
    rows: Record<string, unknown>[],
  ) => void;
  restoreFocusRef?: { current: HTMLElement | null } | undefined;
}

function PopUpConfirmation({
  setOpenPopUpConfirmation,
  onDeleted,
  availableBatches,
  defaultBatchId,
  onDownloadBackup,
  restoreFocusRef,
}: PopUpConfirmationProps) {
  const handlePreviewCount = async (
    scope: RemovalScope,
  ): Promise<RemovalPreviewResult> => {
    if (!scope.import_batch_id) {
      return { success: false, message: "Enter an import batch ID first." };
    }
    const result = await deleteImportedUsers({
      import_batch_id: scope.import_batch_id,
      confirm: false,
    });
    if (result.success) {
      return {
        success: true,
        matchingCount: result.data.matchingCount ?? 0,
        snapshotToken:
          typeof result.data.snapshotToken === "string"
            ? result.data.snapshotToken
            : undefined,
        roleCounts: result.data.roleCounts,
        excludedPrivilegedCounts: result.data.excludedPrivilegedCounts,
      };
    }
    return { success: false, message: result.message };
  };

  const handleDownloadBackup = onDownloadBackup
    ? async (scope: RemovalScope): Promise<RemovalBackupResult> => {
        if (!scope.import_batch_id) {
          return { success: false, message: "Enter an import batch ID first." };
        }
        const result = await deleteImportedUsers({
          import_batch_id: scope.import_batch_id,
          confirm: false,
          includeRows: true,
        });
        if (!result.success) {
          return { success: false, message: result.message };
        }
        const rows = Array.isArray(result.data.rows) ? result.data.rows : [];
        if (rows.length > 0) {
          onDownloadBackup(scope, rows);
        }
        return {
          success: true,
          matchingCount: result.data.matchingCount ?? rows.length,
          snapshotToken:
            typeof result.data.snapshotToken === "string"
              ? result.data.snapshotToken
              : undefined,
          roleCounts: result.data.roleCounts,
          excludedPrivilegedCounts: result.data.excludedPrivilegedCounts,
        };
      }
    : undefined;

  const handleConfirmDelete = async (
    scope: RemovalScope,
    expectedCount: number,
    expectedSnapshotToken?: string,
  ): Promise<RemovalDeleteResult> => {
    if (!scope.import_batch_id) {
      return { success: false, message: "Enter an import batch ID first." };
    }
    const result = await deleteImportedUsers({
      import_batch_id: scope.import_batch_id,
      confirm: true,
      expectedCount,
      expectedSnapshotToken,
    });
    if (result.success) {
      return { success: true, deletedCount: result.data.deletedCount ?? 0 };
    }
    return { success: false, message: result.message };
  };

  return (
    <ScopedRemovalDialog
      title="Remove imported accounts by batch"
      description="Remove only non-privileged Lecturer or Student accounts created in a specific CSV import batch. Manually created accounts and privileged roles (Admin, SCC, HoP) are unaffected. Check the matching count before confirming."
      allowSemester={false}
      availableBatches={availableBatches}
      defaultBatchId={defaultBatchId}
      onPreviewCount={handlePreviewCount}
      onConfirmDelete={handleConfirmDelete}
      onDownloadBackup={handleDownloadBackup}
      onClose={() => setOpenPopUpConfirmation(false)}
      onDeleted={onDeleted}
      restoreFocusRef={restoreFocusRef}
    />
  );
}

export default PopUpConfirmation;
