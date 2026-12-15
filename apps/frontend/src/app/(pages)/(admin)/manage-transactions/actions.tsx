import type { CsvReport } from "@/app/components/csv-import/CsvImporter";
import type { RemovalScope } from "@/app/components/csv-import/ScopedRemovalDialog";

export const getAllCategory = async () => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}category/all`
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

export const getAllTech = async () => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}technology/all`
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

export const getAllTransactions = async (search: string) => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/get-transaction?search=${encodeURIComponent(search)}`,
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

type TransactionCsvResult =
  | { success: true; data: CsvReport }
  | { success: false; message: string };

export const uploadTransactionsCsv = async (
  file: File
): Promise<TransactionCsvResult> => {
  try {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/upload-transaction-csv`,
      {
        method: "POST",
        credentials: "include",
        body: formData,
      }
    );
    const result = await response.json();

    if (response.ok && result.status && result.data) {
      return { success: true, data: result.data as CsvReport };
    }
    return {
      success: false,
      message:
        typeof result.errors === "string"
          ? result.errors
          : Array.isArray(result.errors)
            ? result.errors.join("; ")
            : "Import failed.",
    };
  } catch {
    return {
      success: false,
      message: "Couldn't reach the server. Please try again.",
    };
  }
};

export const deleteClassTransactions = async (
  params: RemovalScope & {
    confirm?: boolean;
    includeRows?: boolean;
    expectedCount?: number;
  }
) => {
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/class-transactions`,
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
  } catch {
    return {
      success: false as const,
      message: "Couldn't reach the server. Please try again.",
    };
  }
};
