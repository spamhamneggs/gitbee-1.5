import { apiFetch, type ApiResult } from "@/lib/apiFetch";
import type { ListPage } from "@/lib/listPage";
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

export interface ClassTransactionRow {
  id: number;
  semester_id: string;
  lecturer_code: string;
  lecturer_name: string;
  course_code: string;
  course_name: string;
  class: string;
  location: string;
  import_batch_id: string | null;
}

export const getAllTransactions = (search: string, page: number) =>
  apiFetch<ListPage<ClassTransactionRow>>("user/admin/get-transaction", {
    params: { search, page, pageSize: 20 },
    requireData: true,
    fallbackMessage: "Could not load transactions. Please try again.",
  });

export interface ClassTransactionScopes {
  semesterIds: string[];
  importBatchIds: string[];
}

export const getClassTransactionScopes = () =>
  apiFetch<ClassTransactionScopes>("user/admin/class-transaction-scopes", {
    emptyDataFallback: { semesterIds: [], importBatchIds: [] },
    fallbackMessage: "Could not load transaction scopes. Please try again.",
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
