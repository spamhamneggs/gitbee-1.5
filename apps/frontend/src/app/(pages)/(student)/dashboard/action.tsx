const getDashboardData = async (path: string, params?: Record<string, string>, signal?: AbortSignal) => {
  try {
    const api = process.env.NEXT_PUBLIC_BACKEND_API;
    if (!api) throw new Error("NEXT_PUBLIC_BACKEND_API is not configured");
    const url = new URL(path, api.endsWith("/") ? api : `${api}/`);
    url.search = new URLSearchParams(params).toString();
    const response = await fetch(url, { credentials: "include", ...(signal ? { signal } : {}) });
    const result = await response.json();
    if (!response.ok || !result.status) throw new Error("Course data request failed");
    return { success: true as const, data: result.data };
  } catch (error) {
    if (!signal?.aborted) console.warn("Dashboard API request failed:", error);
    return { success: false as const, message: "Could not load your course data. Please try again." };
  }
};

export const getAllSemester = async (signal?: AbortSignal) => {
  const result = await getDashboardData("semester/all", undefined, signal);
  if (!result.success) return result;
  return Array.isArray(result.data)
    ? { success: true as const, data: [...result.data].reverse().slice(0, 7) }
    : { success: false as const, message: "Could not load semesters. Please try again." };
};

export const getCurrentSemester = (signal?: AbortSignal) => getDashboardData("semester/current", undefined, signal);

export const getTranscationByStudent = (semester_id: string, student_id: string, signal?: AbortSignal) => {
  if (!semester_id || !student_id) return Promise.resolve({ success: false as const, message: "Select a semester to view your courses." });
  return getDashboardData("class/student/transaction", { semester_id, student_id }, signal);
};
