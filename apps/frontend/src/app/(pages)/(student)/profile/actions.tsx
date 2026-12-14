import { apiFetch, type ApiResult } from "@/lib/apiFetch";

export const getCurrStudentProject = (student_id: string): Promise<ApiResult> => {
  if (!student_id) {
    return Promise.resolve({
      success: false,
      message: "Student ID is required.",
      status: 0,
    });
  }
  return apiFetch("project/student/all", {
    params: { student_id },
    emptyDataFallback: [],
    fallbackMessage: "Could not load student projects. Please try again.",
  });
};
