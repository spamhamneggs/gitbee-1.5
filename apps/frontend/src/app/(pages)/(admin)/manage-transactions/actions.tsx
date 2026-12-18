import { apiFetch } from "@/lib/apiFetch";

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

export const uploadExcelTransactions = (file: File) => {
  const formData = new FormData();
  formData.append("file", file);
  return apiFetch("user/admin/upload-transaction-excel", {
    method: "POST",
    body: formData,
    fallbackMessage: "Import failed.",
  });
};

export const deleteAllTransaction = () =>
  apiFetch("user/admin/remove-transaction-excel", {
    method: "PATCH",
    fallbackMessage: "Delete failed.",
  });
