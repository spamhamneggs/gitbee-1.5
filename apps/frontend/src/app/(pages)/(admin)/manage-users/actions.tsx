import { apiFetch, type ApiResult } from "@/lib/apiFetch";

export const getAllMajor = () =>
  apiFetch("major/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load majors. Please try again.",
  });

export const updateUserRole = (
  id: string,
  role: string,
  major_ids?: string[]
) =>
  apiFetch("user/admin/update-role", {
    method: "PATCH",
    body: { id: String(id), role, major_ids },
    fallbackMessage: "Could not update this user. Please try again.",
  });

export type UserCsvType = "staff" | "student";

export interface UserCsvReport {
  totalParsed: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  importBatchId?: string | null;
  errors: { line: number; errors: string[] }[];
}

// Imports staff or student accounts from a CSV file. The response reports
// every rejected row, so the caller can show what to fix.
export const uploadUsersCsv = (
  file: File,
  type: UserCsvType
): Promise<ApiResult<UserCsvReport>> => {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<UserCsvReport>(`user/admin/upload-${type}-csv`, {
    method: "POST",
    body: formData,
    requireData: true,
    fallbackMessage: "Import failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
};

export interface UserImportBatches {
  importBatchIds: string[];
}

export const getUserImportBatches = () =>
  apiFetch<UserImportBatches>("user/admin/user-import-batches", {
    emptyDataFallback: { importBatchIds: [] },
    fallbackMessage: "Could not load import batches. Please try again.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });

export const deleteImportedUsers = (params: {
  import_batch_id: string;
  confirm?: boolean;
  includeRows?: boolean;
  expectedCount?: number;
  expectedSnapshotToken?: string | undefined;
}) =>
  apiFetch("user/admin/users", {
    method: "DELETE",
    body: params,
    requireData: true,
    fallbackMessage: "Delete failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
