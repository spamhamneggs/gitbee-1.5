import { apiFetch, type ApiResult } from "@/lib/apiFetch";
import type { CsvReport } from "@/app/components/csv-import/CsvImporter";
import type { RemovalScope } from "@/app/components/csv-import/ScopedRemovalDialog";

export const getAllCategory = () =>
  apiFetch("category/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load categories. Please try again.",
  });

export const getAllMajor = () =>
  apiFetch("major/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load majors. Please try again.",
  });

export const getAllTech = () =>
  apiFetch("technology/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load technologies. Please try again.",
  });

export const getAllTransactions = (search: string) =>
  apiFetch("user/admin/get-transaction", {
    params: { search },
    emptyDataFallback: [],
    fallbackMessage: "Could not load transactions. Please try again.",
  });

export const uploadTransactionsCsv = (
  file: File
): Promise<ApiResult<CsvReport>> => {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch<CsvReport>("user/admin/upload-transaction-csv", {
    method: "POST",
    body: formData,
    requireData: true,
    fallbackMessage: "Import failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
};

export const deleteClassTransactions = (
  params: RemovalScope & {
    confirm?: boolean;
    includeRows?: boolean;
    expectedCount?: number;
    expectedSnapshotToken?: string | undefined;
  }
) =>
  apiFetch("user/admin/class-transactions", {
    method: "DELETE",
    body: params,
    requireData: true,
    fallbackMessage: "Delete failed.",
    networkErrorMessage: "Couldn't reach the server. Please try again.",
  });
