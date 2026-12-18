import { apiFetch } from "@/lib/apiFetch";

const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = (error) => reject(error);
  });
};

export const getAllCategory = () =>
  apiFetch("category/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load categories. Please try again.",
  });

export const getAllTech = () =>
  apiFetch("technology/all", {
    emptyDataFallback: [],
    fallbackMessage: "Could not load technologies. Please try again.",
  });

export const insertProject = async ({
  lecturerId,
  studentLeaderId,
  title,
  description,
  semesterId,
  courseId,
  className,
  githubLink,
  projectLink,
  videoLink,
  thumbnail,
  documentation,
  gallery,
  categoryId,
  selectedTechnologies,
  majorId,
  groupMembersId,
  group,
}: {
  lecturerId: string;
  studentLeaderId: string;
  title: string;
  description: string;
  semesterId: string;
  courseId: string;
  className: string;
  githubLink: string;
  projectLink: string;
  videoLink: string;
  thumbnail?: File | undefined;
  documentation?: File | undefined;
  gallery: File[];
  categoryId: string;
  selectedTechnologies: (string | number)[];
  majorId: number;
  groupMembersId: string[];
  group: number;
}) => {
  try {
    const thumbnailBase64 = thumbnail ? await fileToBase64(thumbnail) : "";
    const documentationBase64 = documentation
      ? await fileToBase64(documentation)
      : "";
    const galleryBase64 = Array.isArray(gallery)
      ? await Promise.all(gallery.map(fileToBase64))
      : [];

    const technologyIds = selectedTechnologies
      .filter((id) => id !== "" && id !== null && id !== undefined)
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id));

    const payload = {
      lecturer_id: lecturerId,
      student_leader_id: studentLeaderId,
      title,
      semester_id: semesterId,
      course_id: courseId,
      class: className,
      github_link: githubLink,
      project_link: projectLink,
      video_link: videoLink,
      documentation: documentationBase64,
      thumbnail: thumbnailBase64,
      description,
      status_id: 1,
      category_id: Number(categoryId),
      major_id: majorId,
      gallery: galleryBase64,
      group_members: groupMembersId,
      technology_ids: technologyIds,
      group: Number(group),
    };

    return await apiFetch("project/insert", {
      method: "POST",
      body: payload,
      fallbackMessage: "Your project could not be submitted. Please try again.",
    });
  } catch (error) {
    console.warn(
      "API request failed (project/insert):",
      error instanceof Error ? error.message : error
    );
    return {
      success: false as const,
      message: "Your project could not be submitted. Please try again.",
      status: 0,
    };
  }
};

export const createGroup = ({
  semester_id,
  course_id,
  student_ids,
  class_id,
}: {
  semester_id: string;
  course_id: string;
  class_id: string;
  student_ids: string[];
}) =>
  apiFetch("group/student/insert", {
    method: "POST",
    body: {
      semester_id,
      course_id,
      class: class_id,
      student_ids,
    },
    fallbackMessage: "Failed to create group",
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

export const getProjectDetail = (
  semester_id: string,
  course_id: string,
  class_id: string,
  student_id: string
) =>
  apiFetch("project/student/history", {
    params: { semester_id, course_id, class: class_id, student_id },
    fallbackMessage: "Could not load your submissions. Please try again.",
  });

export const getGroupDetail = (
  semester_id: string,
  course_id: string,
  class_id: string,
  student_id: string
) =>
  apiFetch("group/student/current", {
    params: { semester_id, course_id, class: class_id, student_id },
    emptyDataFallback: [],
    fallbackMessage: "Could not load your project group. Please try again.",
  });

export const getStudentDataInClass = (
  semester_id: string,
  course_id: string,
  class_id: string
) =>
  apiFetch("class/student/list", {
    params: { semester_id, course_id, class: class_id },
    emptyDataFallback: [],
    fallbackMessage: "Could not load class students. Please try again.",
  });
