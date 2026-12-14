import { apiFetch, type ApiResult } from "@/lib/apiFetch";

export const getAllMajor = () =>
  apiFetch("major/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load majors. Please try again.",
  });

export const getAllUsers = (search?: string, roleFilter?: string) =>
  apiFetch("user/admin/get-user", {
    params: {
      search: search || undefined,
      roleFilter: roleFilter || undefined,
    },
    emptyDataFallback: [],
    fallbackMessage: "Could not load users. Please try again.",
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

export const deleteAllUser = () =>
  apiFetch("user/admin/remove-user-excel", {
    method: "PATCH",
    fallbackMessage: "Delete failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
