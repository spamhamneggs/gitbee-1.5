import { apiFetch, type ApiResult } from "@/lib/apiFetch";

export interface StudentCsvReport {
  totalParsed: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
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
