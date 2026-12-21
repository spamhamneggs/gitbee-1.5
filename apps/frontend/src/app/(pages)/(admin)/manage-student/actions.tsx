import { apiFetch, type ApiResult } from "@/lib/apiFetch";
import type { RemovalScope } from "@/app/components/csv-import/ScopedRemovalDialog";

export interface StudentCsvReport {
  totalParsed: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  importBatchId?: string | null;
  errors: { line: number; errors: string[] }[];
}

// Imports student accounts from a CSV file. The response reports every rejected
// row, so the caller can show what to fix.
export const uploadStudentsCsv = (
  file: File
): Promise<ApiResult<StudentCsvReport>> => {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<StudentCsvReport>("user/admin/upload-student-csv", {
    method: "POST",
    body: formData,
    requireData: true,
    fallbackMessage: "Import failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
};

// Imports student lab class enrolments (studentListTransaction) from a CSV file.
export const uploadStudentRosterCsv = (
  file: File
): Promise<ApiResult<StudentCsvReport>> => {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<StudentCsvReport>("user/admin/upload-student-roster-csv", {
    method: "POST",
    body: formData,
    requireData: true,
    fallbackMessage: "Import failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
};

export interface StudentEnrolmentScopes {
  semesterIds: string[];
  importBatchIds: string[];
}

export const getStudentEnrolmentScopes = () =>
  apiFetch<StudentEnrolmentScopes>("user/admin/student-enrolment-scopes", {
    emptyDataFallback: { semesterIds: [], importBatchIds: [] },
    fallbackMessage: "Could not load roster scopes. Please try again.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });

export const deleteStudentEnrolments = (
  params: RemovalScope & {
    confirm?: boolean;
    includeRows?: boolean;
    expectedCount?: number;
    expectedSnapshotToken?: string | undefined;
  }
) =>
  apiFetch("user/admin/student-enrolments", {
    method: "DELETE",
    body: params,
    requireData: true,
    fallbackMessage: "Delete failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
