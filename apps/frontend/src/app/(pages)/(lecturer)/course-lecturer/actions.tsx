import { apiFetch } from "@/lib/apiFetch";

export const getAllGroupByClass = (
  semester_id: string,
  course_id: string,
  class_id: string
) =>
  apiFetch("project/lecturer/class", {
    params: { semester_id, course_id, class: class_id },
    fallbackMessage: "Could not load class projects. Please try again.",
  });

export const deleteGroup = (
  semester_id: string,
  course_id: string,
  class_id: string,
  group: string | number
) =>
  apiFetch("group/lecturer/remove", {
    method: "PATCH",
    body: {
      semester_id,
      course_id,
      class: class_id,
      group: Number(group),
    },
    fallbackMessage: "Could not remove group. Please try again.",
  });

export const finalizeClassProject = (
  semester_id: string,
  course_id: string,
  class_id: string,
  lecturer_id: string,
  assessments: any[],
  fallbackMessage = "Could not finalize class projects. Please try again."
) =>
  apiFetch("assessment/insert", {
    method: "POST",
    body: {
      semester_id,
      course_id,
      class: class_id,
      lecturer_id,
      assessments,
    },
    fallbackMessage,
  });

/** Replaces the grade of one Graded project, from the version the form started on. */
export const correctProjectGrade = (
  semester_id: string,
  course_id: string,
  class_id: string,
  lecturer_id: string,
  assessment: { project_id: string; version: number; grade: number; reason: string }
) =>
  finalizeClassProject(
    semester_id,
    course_id,
    class_id,
    lecturer_id,
    [assessment],
    "Could not save the corrected grade. Please try again."
  );
