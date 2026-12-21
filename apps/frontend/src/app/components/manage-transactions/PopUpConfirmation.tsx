import ScopedRemovalDialog, {
  type RemovalBackupResult,
  type RemovalDeleteResult,
  type RemovalPreviewResult,
  type RemovalScope,
} from "@/app/components/csv-import/ScopedRemovalDialog";
import { deleteClassTransactions } from "@/app/(pages)/(admin)/manage-transactions/actions";

interface PopUpConfirmationProps {
  setOpenPopUpConfirmation: (value: boolean) => void;
  onDeleted: (deletedCount: number) => void;
  availableSemesters: string[];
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
  availableSemesters,
  availableBatches,
  defaultBatchId,
  onDownloadBackup,
  restoreFocusRef,
}: PopUpConfirmationProps) {
  const handlePreviewCount = async (
    scope: RemovalScope,
  ): Promise<RemovalPreviewResult> => {
    const result = await deleteClassTransactions({
      ...scope,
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
      };
    }
    return { success: false, message: result.message };
  };

  const handleDownloadBackup = onDownloadBackup
    ? async (scope: RemovalScope): Promise<RemovalBackupResult> => {
        const result = await deleteClassTransactions({
          ...scope,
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
        };
      }
    : undefined;

  const handleConfirmDelete = async (
    scope: RemovalScope,
    expectedCount: number,
    expectedSnapshotToken?: string,
  ): Promise<RemovalDeleteResult> => {
    const result = await deleteClassTransactions({
      ...scope,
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
      title="Remove class transactions"
      description="Remove class transactions scoped to a semester and/or import batch. Check the matching row count before confirming."
      allowSemester={true}
      availableSemesters={availableSemesters}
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
