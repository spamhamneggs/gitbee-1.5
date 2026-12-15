export const getAllMajor = async () => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}major/all`
    );
    const result = await response.json();

    if (result.status) {
      return { success: true, data: result.data ? result.data : "" };
    } else {
      return { success: false, message: result.message };
    }
  } catch (error: any) {
    console.error("API call failed:", error.message);
  }
};

export const getAllUsers = async (search?: string, roleFilter?: string) => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/get-user?search=${search}`,
      { credentials: "include" }
    );
    const result = await response.json();

    if (result.status) {
      return { success: true, data: result.data ? result.data : "" };
    } else {
      return { success: false, message: result.message };
    }
  } catch (error: any) {
    console.error("API call failed:", error.message);
  }
};

export const updateUserRole = async (
  id: string,
  role: string,
  major_ids?: string[]
) => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/update-role`,
      {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id, role, major_ids }),
      }
    );
    const result = await response.json();

    if (result.status) {
      return { success: true, data: result.data ? result.data : "" };
    } else {
      return { success: false, message: result.message };
    }
  } catch (error: any) {
    console.error("API call failed:", error.message);
  }
};

export type UserCsvType = "staff" | "student";

export interface UserCsvReport {
  totalParsed: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  importBatchId?: string | null;
  errors: { line: number; errors: string[] }[];
}

type UserCsvResult =
  | { success: true; data: UserCsvReport }
  | { success: false; message: string };

// Imports staff or student accounts from a CSV file. The response reports
// every rejected row, so the caller can show what to fix.
export const uploadUsersCsv = async (
  file: File,
  type: UserCsvType
): Promise<UserCsvResult> => {
  try {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/upload-${type}-csv`,
      {
        method: "POST",
        credentials: "include",
        body: formData,
      }
    );
    const result = await response.json();

    if (response.ok && result.status && result.data) {
      return { success: true, data: result.data as UserCsvReport };
    }
    return {
      success: false,
      message:
        typeof result.errors === "string" ? result.errors : "Import failed.",
    };
  } catch {
    return {
      success: false,
      message: "Couldn't reach the server. Please try again.",
    };
  }
};

export const deleteImportedUsers = async (params: {
  import_batch_id: string;
  confirm?: boolean;
  includeRows?: boolean;
  expectedCount?: number;
}) => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/users`,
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
      message:
        typeof result.errors === "string"
          ? result.errors
          : Array.isArray(result.errors)
            ? result.errors.join("; ")
            : "Delete failed.",
    };
  } catch (error: any) {
    console.error("API call failed:", error.message);
    return {
      success: false as const,
      message: "Couldn't reach the server. Please try again.",
    };
  }
};
