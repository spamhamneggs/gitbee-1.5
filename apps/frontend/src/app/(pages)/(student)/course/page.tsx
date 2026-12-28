"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import PopUpInsert from "@/app/components/course/PopUpInsert";
import HiddenNote from "@/app/components/HiddenNote";
import {
  deleteGroup,
  getAllCategory,
  getAllTech,
  getGroupDetail,
  getProjectDetail,
} from "./actions";
import { getAllMajor } from "../../explore/actions";
import { getTranscationByStudent } from "../dashboard/action";
import { useAuth } from "@/app/context/AuthContext";
import Link from "next/link";
import Image from "next/image";
import { SiGithub } from "react-icons/si";
import { BsGlobe2 } from "react-icons/bs";
import { useSearchParams } from "next/navigation";
import { IoIosVideocam } from "react-icons/io";
import { MdDelete } from "react-icons/md";

const projectStatuses: Record<number, { label: string; className: string }> = {
  1: { label: "Submitted", className: "bg-purple-100 text-purple-700" },
  2: { label: "Graded", className: "bg-green-100 text-green-700" },
  3: { label: "Reviewed", className: "bg-blue-100 text-blue-700" },
  4: { label: "Finalized", className: "bg-orange-100 text-orange-700" },
};

const Page = () => {
  const searchParams = useSearchParams();
  const course_code = searchParams.get("course_code");
  const course_name = searchParams.get("course_name");
  const semester_id = searchParams.get("semester_id");
  const class_id = searchParams.get("class_id");
  const { session } = useAuth();
  const studentId = session?.nim ?? "";
  const uploadRef = useRef<HTMLButtonElement>(null);
  const submissionHeadingRef = useRef<HTMLHeadingElement>(null);
  const majorRetryPendingRef = useRef(false);
  const requestRef = useRef(0);
  const { toast } = useToast();
  const [showInsertForm, setShowInsertForm] = useState(false);
  const [groupDetail, setGroupDetail] = useState<any>([]);
  const [projectDetail, setProjectDetail] = useState<any[]>([]);
  const [classTransactionDetail, setClassTransactionDetail] = useState<any>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<any>([]);
  const [majors, setMajors] = useState<{ id: number; name: string }[]>([]);
  const [majorError, setMajorError] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [technologies, setTechnologies] = useState<any>([]);
  const [loadedCourseKey, setLoadedCourseKey] = useState<string | null>(null);
  const [notFoundKey, setNotFoundKey] = useState<string | null>(null);
  const courseKey = JSON.stringify([semester_id, course_code, class_id, studentId]);
  const hasCourseParams = Boolean(semester_id?.trim() && course_code?.trim() && class_id?.trim());
  const courseNotFound = !hasCourseParams || notFoundKey === courseKey;
  const isLoading = loading || (!error && !courseNotFound && loadedCourseKey !== courseKey);
  const canUpload =
    loadedCourseKey === courseKey && !courseNotFound && !error &&
    projectDetail.every((project) => project?.projectDetail?.status_id === 1);

  const handleDeleteGroup = async () => {
    const result = await deleteGroup(
      semester_id ? semester_id : "",
      course_code ? course_code : "",
      class_id ? class_id : "",
      groupDetail[0]?.group
    );
    if (!result?.success) {
      toast({
        title: "Could not remove group",
        description: result?.message ?? "Please try again.",
        variant: "destructive",
      });
      return;
    }

    fetchData();
  };

  const fetchData = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);

    try {
      if (!hasCourseParams) return;
      const courses = await getTranscationByStudent(semester_id ?? "", studentId);
      if (requestId !== requestRef.current) return;
      if (!courses.success || !Array.isArray(courses.data)) {
        setError("Couldn't load your course. Please try again.");
        return;
      }
      if (!courses.data.some((course: any) => course.course_code === course_code && course.class === class_id)) {
        setNotFoundKey(courseKey);
        return;
      }
      setNotFoundKey(null);

      const resultProjectDetail = await getProjectDetail(
        semester_id ?? "", course_code ?? "", class_id ?? "", studentId
      );
      if (requestId !== requestRef.current) return;
      const projects = resultProjectDetail?.data?.updatedProjects;
      if (!resultProjectDetail?.success || !Array.isArray(projects)) {
        setError("Couldn't load your submissions. Please try again.");
        return;
      }
      setProjectDetail(projects);
      setClassTransactionDetail(resultProjectDetail.data.classTransactions);

      if (projects.length > 0) {
        setGroupDetail(projects[0]?.projectGroups);
      } else {
        const resultDetailGroup = await getGroupDetail(
          semester_id ?? "", course_code ?? "", class_id ?? "", studentId
        );
        if (requestId !== requestRef.current) return;
        if (!resultDetailGroup?.success || !Array.isArray(resultDetailGroup.data)) {
          setError("Couldn't load your project group. Please try again.");
          return;
        }
        setGroupDetail(resultDetailGroup.data);
      }

      const [resultCategories, resultTechnology, resultMajors] = await Promise.all([getAllCategory(), getAllTech(), getAllMajor().catch(() => null)]);
      if (requestId !== requestRef.current) return;
      if (!resultMajors?.success || !Array.isArray(resultMajors.data) || resultMajors.data.length === 0) {
        setMajorError("Project majors are unavailable. Upload is disabled. Please contact your administrator or try again.");
      } else {
        setMajorError(null);
        setMajors(resultMajors.data);
      }
      setCategories(resultCategories?.data);
      setTechnologies(resultTechnology?.data);
      setLoadedCourseKey(courseKey);
    } catch {
      if (requestId === requestRef.current) setError("Couldn't load your submissions. Please try again.");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [semester_id, course_code, class_id, studentId, hasCourseParams, courseKey,
    setLoading, setError, setNotFoundKey, setProjectDetail, setClassTransactionDetail,
    setGroupDetail, setCategories, setTechnologies, setLoadedCourseKey, setMajors, setMajorError]);

  useEffect(() => {
    void fetchData();
    return () => { requestRef.current += 1; };
  }, [fetchData]);

  const restoreMajorRetryFocus = useCallback((node: HTMLElement | null) => {
    if (!node || isLoading || !majorRetryPendingRef.current) return;
    majorRetryPendingRef.current = false;
    if (document.activeElement !== document.body) return;
    if (!majorError && canUpload) uploadRef.current?.focus();
    else if (error || !canUpload) submissionHeadingRef.current?.focus();
  }, [isLoading, majorError, canUpload, error]);

  if (courseNotFound) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 pb-12 pt-24 sm:px-8 sm:pt-28 lg:px-12">
        <section className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <h1 className="text-2xl font-semibold text-slate-900">Course not found</h1>
          <p role="alert" className="mt-3 text-sm text-slate-600">This course is unavailable or you are not enrolled in this class.</p>
          <Link href="/dashboard" className="mt-6 inline-block rounded px-3 py-2 text-sm text-primary-binus underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">Back to my courses</Link>
        </section>
      </div>
    );
  }

  const currentProject = loadedCourseKey === courseKey ? projectDetail[0] : undefined;
  const detail = currentProject?.projectDetail;
  const gallery = currentProject?.galleries?.filter((file: any) => file?.image?.trim()) ?? [];

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-12 pt-24 sm:px-8 sm:pt-28 lg:px-12">
      <Breadcrumb className="mb-6">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/dashboard" className="text-slate-500 hover:text-primary-binus">
              My courses
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="text-slate-600">{course_code}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="min-w-0">
          <h1 className="font-montserrat text-2xl font-semibold leading-tight text-slate-900 sm:text-3xl">
            {course_name ?? course_code}
          </h1>
          <p className="mt-3 text-sm text-slate-500">{course_code}</p>
        </div>
        <p className="rounded-lg bg-secondary-binus/50 px-3 py-2 text-sm font-medium text-primary-binus">
          Class {class_id?.toUpperCase()}
        </p>
      </header>

      <section ref={restoreMajorRetryFocus} aria-labelledby="submission-heading" className="mb-6 overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-5 py-5 sm:px-6">
          <h2 ref={submissionHeadingRef} tabIndex={-1} id="submission-heading" className="text-lg font-semibold text-slate-900">Project submission</h2>
          {canUpload && !isLoading && (
            <button
              ref={uploadRef}
              type="button"
              disabled={Boolean(majorError)}
              className="rounded-lg bg-primary-binus px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-binus/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => setShowInsertForm(true)}
            >
              Upload project
            </button>
          )}
        </div>
        {majorError && canUpload && (
          <div className="border-b border-slate-100 px-6 py-4 text-sm">
            <p role="alert" className="text-amber-800">{isLoading ? "" : majorError}</p>
            {isLoading && <p role="status" className="text-slate-600">Checking project majors...</p>}
            <button type="button" aria-disabled={isLoading} aria-busy={isLoading}
              onClick={() => {
                if (isLoading || majorRetryPendingRef.current) return;
                majorRetryPendingRef.current = true;
                return fetchData();
              }} className="mt-2 rounded px-3 py-2 text-primary-binus underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus aria-disabled:opacity-50">Retry majors</button>
          </div>
        )}
        {isLoading ? (
          <p role="status" className="px-6 py-10 text-center text-sm text-slate-500">Loading submissions...</p>
        ) : error ? (
          <div className="px-6 py-10 text-center">
            <p role="alert" className="text-sm text-red-700">{error}</p>
            <button type="button" className="mt-3 rounded px-3 py-2 text-sm text-primary-binus underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus" onClick={fetchData}>
              Retry
            </button>
          </div>
        ) : projectDetail.length > 0 ? (
          <div className="px-5 sm:px-6">
            <Table role="table" aria-label="Project submissions">
              <TableHeader className="hidden sm:table-header-group">
                <TableRow>
                  <TableHead className="pl-0">Project</TableHead>
                  <TableHead>Uploaded by</TableHead>
                  <TableHead>Uploaded on</TableHead>
                  <TableHead className="pr-0 text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody role="rowgroup" className="block sm:table-row-group">
                {projectDetail.map((project: any) => {
                  const status = projectStatuses[project?.projectDetail?.status_id];
                  return (
                    <TableRow key={project?.id} role="row" className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-5 py-5 hover:bg-transparent sm:table-row sm:py-0">
                      <TableCell role="cell" className="order-1 min-w-0 p-0 font-medium text-slate-900 sm:py-5 sm:pr-4">
                        <span className="mb-1 block text-xs font-normal text-slate-500 sm:hidden">Project</span>
                        {project?.projectDetail?.title}
                        <HiddenNote project={project} />
                      </TableCell>
                      <TableCell role="cell" className="order-3 p-0 text-slate-600 sm:p-4">
                        <span className="mb-1 block text-xs text-slate-500 sm:hidden">Uploaded by</span>
                        {project?.student_leader_id}
                      </TableCell>
                      <TableCell role="cell" className="order-4 p-0 text-slate-600 sm:p-4">
                        <span className="mb-1 block text-xs text-slate-500 sm:hidden">Uploaded on</span>
                        <time dateTime={project?.created_at} className="text-slate-600">
                          {new Date(project?.created_at).toLocaleString("en-GB", {
                            day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
                          })}
                        </time>
                      </TableCell>
                      <TableCell role="cell" className="order-2 p-0 text-right sm:py-4 sm:pl-4">
                        <span className="mb-1 block text-xs text-slate-500 sm:hidden">Status</span>
                        <span className={`${status?.className ?? "bg-gray-100 text-gray-700"} inline-block whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium`}>
                          {status?.label ?? "Unknown"}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="mx-auto max-w-md px-6 py-12 text-center">
            <h3 className="font-medium text-slate-900">No projects submitted yet.</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Upload your project to get started. You can add your group members and review your work before submitting.
            </p>
          </div>
        )}
      </section>

      {!error && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          {detail && (
            <article className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="p-5 sm:p-6">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="break-words font-montserrat text-xl font-semibold text-slate-900 sm:text-2xl">{detail.title}</h2>
                    <p className="mt-2 text-sm text-slate-500">
                      {categories?.find((category: any) => category?.id === detail.category_id)?.name}
                    </p>
                  </div>
                  {detail.thumbnail?.trim() && (
                    <Image src={detail.thumbnail.trim()} width={160} height={160} alt={`${detail.title} project cover`} unoptimized className="h-20 w-20 shrink-0 rounded-lg border border-slate-100 bg-slate-50 object-contain sm:h-28 sm:w-28" />
                  )}
                </div>
                <p className="mt-5 max-w-prose whitespace-pre-wrap text-sm leading-7 text-slate-600">{detail.description}</p>
                {currentProject.projectTechnologies?.length > 0 && (
                  <ul aria-label="Technologies" className="mt-5 flex flex-wrap gap-2">
                    {currentProject.projectTechnologies.map((tech: any) => (
                      <li key={tech.technology_name} className="rounded-md bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{tech.technology_name}</li>
                    ))}
                  </ul>
                )}
                <div className="mt-6 flex flex-wrap gap-x-6 gap-y-3 border-t border-slate-100 pt-5">
                  {detail.github_link && (
                    <Link href={detail.github_link} className="inline-flex min-h-10 items-center gap-2 rounded text-sm font-medium text-primary-binus underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                      <SiGithub aria-hidden="true" className="shrink-0" /> Source code
                    </Link>
                  )}
                  {detail.project_link && (
                    <Link href={detail.project_link} className="inline-flex min-h-10 items-center gap-2 rounded text-sm font-medium text-primary-binus underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                      <BsGlobe2 aria-hidden="true" className="shrink-0" /> View project
                    </Link>
                  )}
                  {detail.video_link && (
                    <Link href={detail.video_link} className="inline-flex min-h-10 items-center gap-2 rounded text-sm font-medium text-primary-binus underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                      <IoIosVideocam aria-hidden="true" className="shrink-0" /> Watch demo
                    </Link>
                  )}
                </div>
                {gallery.length > 0 && (
                  <section aria-labelledby="gallery-heading" className="mt-6 border-t border-slate-100 pt-6">
                    <h3 id="gallery-heading" className="mb-4 text-sm font-semibold text-slate-900">Project gallery</h3>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {gallery.map((file: any, index: number) => (
                        <Image key={file.id} src={file.image.trim()} width={576} height={384} alt={`Project gallery image ${index + 1}`} unoptimized className="aspect-video w-full rounded-lg border border-slate-100 bg-slate-50 object-contain" />
                      ))}
                    </div>
                  </section>
                )}
                {detail.documentation && (
                  <section aria-labelledby="documentation-heading" className="mt-6 border-t border-slate-100 pt-6">
                    <h3 id="documentation-heading" className="mb-4 text-sm font-semibold text-slate-900">Documentation</h3>
                    <button type="button" aria-expanded={previewKey === `${courseKey}:${detail.documentation}`} aria-controls="documentation-preview"
                      className="rounded px-3 py-2 text-sm text-primary-binus underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus"
                      onClick={() => setPreviewKey(previewKey === `${courseKey}:${detail.documentation}` ? null : `${courseKey}:${detail.documentation}`)}>
                      {previewKey === `${courseKey}:${detail.documentation}` ? "Hide documentation" : "Preview documentation"}
                    </button>
                    {previewKey === `${courseKey}:${detail.documentation}` && <iframe id="documentation-preview" title="Project documentation" src={detail.documentation} className="h-[32rem] w-full rounded-lg border border-slate-200" />}
                  </section>
                )}
              </div>
            </article>
          )}
          {loadedCourseKey === courseKey && groupDetail?.length > 0 && (
            <aside aria-labelledby="group-heading" className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="group-heading" className="font-semibold text-slate-900">Project group</h2>
                  <p className="mt-1 text-xs text-slate-500">{groupDetail.length} {groupDetail.length === 1 ? "member" : "members"}</p>
                </div>
                {projectDetail.length === 0 && !isLoading && (
                  <button
                    type="button"
                    aria-label="Delete group"
                    onClick={() => {
                      if (confirm(`Delete group ${groupDetail[0]?.group}?`)) handleDeleteGroup();
                    }}
                    className="rounded-md p-2 text-red-600 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                  >
                    <MdDelete aria-hidden="true" className="h-5 w-5 fill-current" />
                  </button>
                )}
              </div>
              <ul className="mt-4 divide-y divide-slate-100">
                {groupDetail.map((member: any) => (
                  <li key={member.student_id} className="py-3 first:pt-0 last:pb-0">
                    <p className="break-words text-sm font-medium text-slate-700">{member.student_name}</p>
                    <p className="mt-1 text-xs text-slate-500">{member.student_id}</p>
                  </li>
                ))}
              </ul>
            </aside>
          )}
        </div>
      )}
      {showInsertForm && canUpload && (
        <PopUpInsert
          groupMembers={groupDetail ?? []}
          group={detail?.group}
          fetchData={fetchData}
          setShowInsertForm={setShowInsertForm}
          restoreFocusRef={uploadRef}
          toast={toast}
          technologies={technologies}
          majors={majors}
          categories={categories}
          course_code={course_code ?? ""}
          semester_id={semester_id ?? ""}
          class_id={class_id ?? ""}
          userId={session?.nim}
          lecturer_id={classTransactionDetail?.lecturer_code}
        />
      )}
    </div>
  );
};

export default Page;
