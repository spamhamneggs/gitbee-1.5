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

/** Hides the project from Explore (1) or shows it there again (0). */
export const setProjectVisibility = (id_project: string, is_disable: 0 | 1) =>
  apiFetch("project/admin/visibility", {
    method: "PATCH",
    body: { project_id: Number(id_project), is_disable },
    fallbackMessage: "Project visibility could not be updated. Please try again.",
  });
