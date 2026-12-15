import type { RemovalScope } from "@/app/components/csv-import/ScopedRemovalDialog";

export interface StudentCsvReport {
  totalParsed: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  importBatchId?: string | null;
  errors: { line: number; errors: string[] }[];
}

type StudentCsvResult =
  | { success: true; data: StudentCsvReport }
  | { success: false; message: string };

const formatError = (errors: unknown, fallback: string) =>
  typeof errors === "string"
    ? errors
    : Array.isArray(errors)
      ? errors.join("; ")
      : fallback;

// Imports student accounts from a CSV file. The response reports every rejected
// row, so the caller can show what to fix.
export const uploadStudentsCsv = async (
  file: File
): Promise<StudentCsvResult> => {
  try {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/upload-student-csv`,
      {
        method: "POST",
        credentials: "include",
        body: formData,
      }
    );
    const result = await response.json();

    if (response.ok && result.status && result.data) {
      return { success: true, data: result.data as StudentCsvReport };
    }
    return {
      success: false,
      message: formatError(result.errors, "Import failed."),
    };
  } catch {
    return {
      success: false,
      message: "Couldn't reach the server. Please try again.",
    };
  }
};

// Imports student lab class enrolments (studentListTransaction) from a CSV file.
export const uploadStudentRosterCsv = async (
  file: File
): Promise<StudentCsvResult> => {
  try {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/upload-student-roster-csv`,
      {
        method: "POST",
        credentials: "include",
        body: formData,
      }
    );
    const result = await response.json();

    if (response.ok && result.status && result.data) {
      return { success: true, data: result.data as StudentCsvReport };
    }
    return {
      success: false,
      message: formatError(result.errors, "Import failed."),
    };
  } catch {
    return {
      success: false,
      message: "Couldn't reach the server. Please try again.",
    };
  }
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

export const getStudentEnrolments = async (search = "") => {
  try {
    const query = search ? `?search=${encodeURIComponent(search)}` : "";
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/get-student${query}`,
      { credentials: "include" }
    );
    const result = await response.json();

    if (response.ok && result.status && Array.isArray(result.data)) {
      return { success: true as const, data: result.data as StudentEnrolmentRow[] };
    }
    return {
      success: false as const,
      message: formatError(result.errors, "Fetch failed."),
    };
  } catch {
    return {
      success: false as const,
      message: "Couldn't reach the server. Please try again.",
    };
  }
};

export const deleteStudentEnrolments = async (
  params: RemovalScope & {
    confirm?: boolean;
    includeRows?: boolean;
    expectedCount?: number;
  }
) => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/student-enrolments`,
      {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }
    );
    const result = await response.json();

    if (response.ok && result.status && result.data) {
      return { success: true as const, data: result.data };
    }
    return {
      success: false as const,
      message: formatError(result.errors, "Delete failed."),
    };
  } catch {
    return {
      success: false as const,
      message: "Couldn't reach the server. Please try again.",
    };
  }
};
