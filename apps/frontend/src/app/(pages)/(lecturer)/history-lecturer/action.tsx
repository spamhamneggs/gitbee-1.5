import { apiFetch } from "@/lib/apiFetch";
import type { ListPage } from "@/lib/listPage";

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

export const getHistoryByLecturer = (
  semester_id: string | undefined,
  lecturer_id: string,
  search: string,
  page: number
) => {
  if (!lecturer_id) {
    return Promise.resolve({
      success: false as const,
      message: "Lecturer account is required.",
      status: 0,
    });
  }
  return apiFetch<ListPage>("project/lecturer/all-reviewed", {
    params: {
      semester_id: semester_id || undefined,
      lecturer_id,
      search,
      page,
      pageSize: 20,
    },
    requireData: true,
    fallbackMessage: "Could not load grading history. Please try again.",
  });
};
