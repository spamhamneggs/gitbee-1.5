import { apiFetch } from "@/lib/apiFetch";
import type { ListPage } from "@/lib/listPage";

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
  major_id: string,
  semester_id: string | undefined,
  list: string,
  page: number
) => {
  if (!semester_id) {
    return Promise.resolve({
      success: false as const,
      message: "Select a semester.",
      status: 0,
    });
  }
  return apiFetch<ListPage>("project/scc/dashboard", {
    params: { search, major_id, semester_id, list, page, pageSize: 12 },
    requireData: true,
    fallbackMessage: "Could not load projects. Please try again.",
  });
};

export const setProjectStatus = (
  projectId: string | number,
  isRecommended: number
) =>
  apiFetch("reviewed-project/scc/insert", {
    method: "POST",
    body: {
      project_id: Number(projectId),
      is_recommended: isRecommended,
      feedback: "",
    },
    fallbackMessage: "Project could not be finalized. Please try again.",
  });
