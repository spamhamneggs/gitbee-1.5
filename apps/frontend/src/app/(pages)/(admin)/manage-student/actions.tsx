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

export interface StudentEnrolmentRow {
  id: number;
  semester_id: string;
  student_id: string;
  student_name: string;
  course_code: string;
  class: string;
  import_batch_id?: string | null;
}

export const getStudentEnrolments = (search = "") =>
  apiFetch<StudentEnrolmentRow[]>("user/admin/get-student", {
    params: search ? { search } : undefined,
    emptyDataFallback: [],
    fallbackMessage: "Fetch failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });

export const deleteStudentEnrolments = (
  params: RemovalScope & {
    confirm?: boolean;
    includeRows?: boolean;
    expectedCount?: number;
  }
) =>
  apiFetch("user/admin/student-enrolments", {
    method: "DELETE",
    body: params,
    requireData: true,
    fallbackMessage: "Delete failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
