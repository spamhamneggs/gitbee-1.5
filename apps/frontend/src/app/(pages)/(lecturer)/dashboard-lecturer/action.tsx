export const getTranscationByLecturer = async (
  semester_id: string,
  lecturer_id: string,
  course_id: string,
  signal?: AbortSignal
) => {
  if (!semester_id || !lecturer_id) return { success: false, message: "Select a semester." };
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}class/lecturer/transaction?${new URLSearchParams({ semester_id, lecturer_id, course_id })}`,
      { credentials: "include", ...(signal ? { signal } : {}) }
    );
    const result = await response.json();

    if (response.ok && result.status) {
      return { success: true, data: result.data ?? [] };
    } else {
      return { success: false, message: result.message };
    }
  } catch (error: any) {
    if (!signal?.aborted) console.error("API call failed:", error.message);
  }
};

export const getCoursesByLecturer = async (
  semester_id: string,
  lecturer_id: string,
  signal?: AbortSignal
) => {
  if (!semester_id || !lecturer_id) return { success: false, message: "Select a semester." };
  try {
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_BACKEND_API}class/lecturer/list-course?${new URLSearchParams({ semester_id, lecturer_id })}`,
      { credentials: "include", ...(signal ? { signal } : {}) }
    );
    const result = await response.json();

    if (response.ok && result.status) {
      return { success: true, data: result.data ?? [] };
    } else {
      return { success: false, message: result.message };
    }
  } catch (error: any) {
    if (!signal?.aborted) console.error("API call failed:", error.message);
  }
};
