import { apiFetch } from "@/lib/apiFetch";
import type { ListPage } from "@/lib/listPage";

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

export const getAllSemester = async () => {
  const result = await apiFetch<unknown[]>("semester/all", {
    fallbackMessage: "Could not load semesters. Please try again.",
  });
  if (!result.success) return result;
  return Array.isArray(result.data)
    ? { ...result, data: [...result.data].reverse().slice(0, 7) }
    : {
        success: false as const,
        message: "Could not load semesters. Please try again.",
        status: result.status,
      };
};

export const getCurrentSemester = () =>
  apiFetch("semester/current", {
    fallbackMessage: "Could not load current semester. Please try again.",
  });

export const getAllProjects = (
  search: string,
  categoryFilter: string,
  majorFilter: string,
  semester_id: string | undefined,
  list: string,
  page: number
) =>
  apiFetch<ListPage>("project/admin/dashboard", {
    params: {
      search,
      categoryFilter,
      majorFilter,
      semester_id: semester_id || undefined,
      list,
      page,
      pageSize: 20,
    },
    requireData: true,
    fallbackMessage: "Could not load projects. Please try again.",
  });

export const getProjectById = (id: string) =>
  apiFetch("project/admin/detail", {
    params: { id },
    fallbackMessage: "Could not load project detail. Please try again.",
  });
