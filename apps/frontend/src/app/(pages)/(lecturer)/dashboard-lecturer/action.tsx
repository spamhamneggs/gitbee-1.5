import { apiFetch } from "@/lib/apiFetch";

export const getTranscationByLecturer = (
  semester_id: string,
  lecturer_id: string,
  course_id: string,
  signal?: AbortSignal
) => {
  if (!semester_id || !lecturer_id) {
    return Promise.resolve({
      success: false as const,
      message: "Select a semester.",
      status: 0,
    });
  }
  return apiFetch("class/lecturer/transaction", {
    params: { semester_id, lecturer_id, course_id },
    signal,
    emptyDataFallback: [],
    fallbackMessage: "Could not load classes. Please try again.",
  });
};

export const getCoursesByLecturer = (
  semester_id: string,
  lecturer_id: string,
  signal?: AbortSignal
) => {
  if (!semester_id || !lecturer_id) {
    return Promise.resolve({
      success: false as const,
      message: "Select a semester.",
      status: 0,
    });
  }
  return apiFetch("class/lecturer/list-course", {
    params: { semester_id, lecturer_id },
    signal,
    emptyDataFallback: [],
    fallbackMessage: "Could not load courses. Please try again.",
  });
};
