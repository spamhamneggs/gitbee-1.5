import { apiFetch } from "@/lib/apiFetch";

const getDashboardData = (
  path: string,
  params?: Record<string, string>,
  signal?: AbortSignal
) =>
  apiFetch(path, {
    params,
    signal,
    fallbackMessage: "Could not load your course data. Please try again.",
    networkErrorMessage: "Could not load your course data. Please try again.",
    useFallbackOnApiError: true,
  });

export const getAllSemester = async (signal?: AbortSignal) => {
  const result = await getDashboardData("semester/all", undefined, signal);
  if (!result.success) return result;
  return Array.isArray(result.data)
    ? { ...result, data: [...result.data].reverse().slice(0, 7) }
    : {
        success: false as const,
        message: "Could not load semesters. Please try again.",
        status: result.status,
      };
};

export const getCurrentSemester = (signal?: AbortSignal) =>
  getDashboardData("semester/current", undefined, signal);

export const getTranscationByStudent = (
  semester_id: string,
  student_id: string,
  signal?: AbortSignal
) => {
  if (!semester_id || !student_id) {
    return Promise.resolve({
      success: false as const,
      message: "Select a semester to view your courses.",
      status: 0,
    });
  }
  return getDashboardData(
    "class/student/transaction",
    { semester_id, student_id },
    signal
  );
};
