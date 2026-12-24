import { apiFetch } from "@/lib/apiFetch";
import type { ListPage } from "@/lib/listPage";

export const getAllCategory = () =>
  apiFetch("category/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load categories. Please try again.",
  });

export const getAllMajor = () =>
  apiFetch("project/hop/majors", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load majors. Please try again.",
  });

export const getAllTech = () =>
  apiFetch("technology/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load technologies. Please try again.",
  });

export const getAllProjects = (
  search: string,
  major_id: string,
  semester_id: string,
  list: string,
  page: number
) => {
  if (!semester_id || !major_id) {
    return Promise.resolve({
      success: false as const,
      message: "Select a semester and major.",
      status: 0,
    });
  }
  return apiFetch<ListPage>("project/hop/dashboard", {
    params: { search, major_id, semester_id, list, page, pageSize: 12 },
    requireData: true,
    fallbackMessage: "Could not load projects. Please try again.",
  });
};

export const setProjectStatus = (
  projectId: string | number,
  is_outstanding: number
) =>
  apiFetch("outstanding-project/hop/insert", {
    method: "POST",
    body: {
      project_id: Number(projectId),
      is_outstanding,
      feedback: "",
    },
    fallbackMessage: "Project could not be finalized. Please try again.",
  });
