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

export const getProjectDetail = (id_project: string) =>
  apiFetch("project/admin/detail", {
    params: { id: id_project },
    fallbackMessage: "Could not load project detail. Please try again.",
  });

export const toggleIsDisable = (id_project: string) =>
  apiFetch("project/admin/disable-toggle", {
    method: "PATCH",
    params: { project_id: id_project },
    fallbackMessage: "Project visibility could not be updated. Please try again.",
  });
