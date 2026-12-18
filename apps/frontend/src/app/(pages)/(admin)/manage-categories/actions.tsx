import { apiFetch } from "@/lib/apiFetch";

export const getAllCategory = () =>
  apiFetch("category/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load categories. Please try again.",
  });

export const getAllTech = () =>
  apiFetch("technology/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load technologies. Please try again.",
  });

export const AddCategory = (name: string) =>
  apiFetch("category/admin/insert", {
    method: "POST",
    body: { name },
    fallbackMessage: "Could not add category. Please try again.",
  });

export const AddTech = (name: string) =>
  apiFetch("technology/admin/insert", {
    method: "POST",
    body: { name },
    fallbackMessage: "Could not add technology. Please try again.",
  });

export const UpdateCategory = (id: string, name: string) =>
  apiFetch("category/admin/update", {
    method: "PATCH",
    body: { id: String(id), name },
    fallbackMessage: "Could not update category. Please try again.",
  });

export const UpdateTechnologies = (id: string, name: string) =>
  apiFetch("technology/admin/update", {
    method: "PATCH",
    body: { id: String(id), name },
    fallbackMessage: "Could not update technology. Please try again.",
  });
