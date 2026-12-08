"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { BsCalendar4Range } from "react-icons/bs";
import DDMenuSemester from "@/app/components/DDMenuSemester";
import { useAuth } from "@/app/context/AuthContext";
import { getAllSemester, getCurrentSemester, getTranscationByStudent } from "./action";

const Page = () => {
  const { session } = useAuth();
  const [listSemester, setListSemester] = useState<any>({ data: [] });
  const [currentSemester, setCurrentSemester] = useState<any>(null);
  const [semesterLoading, setSemesterLoading] = useState(true);
  const [semesterError, setSemesterError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [courses, setCourses] = useState<{ key: string; items: any[]; error?: string } | null>(null);
  const semesterId = currentSemester?.data?.SemesterId as string | undefined;
  const studentId = session?.nim;
  const key = `${studentId ?? ""}:${semesterId ?? ""}`;
  const currentCourses = courses?.key === key ? courses : null;


  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const [semesters, active] = await Promise.all([
          getAllSemester(controller.signal), getCurrentSemester(controller.signal),
        ]);
        if (controller.signal.aborted) return;
        if (!semesters.success || !active.success) {
          setSemesterError("Could not load semesters. Please try again.");
          return;
        }
        setListSemester(semesters);
        const selected = active.data ?? semesters.data[0];
        const id = selected?.SemesterId ?? selected?.SemesterID;
        setCurrentSemester(id ? { data: { SemesterId: id, Description: selected.Description } } : null);
      } catch {
        if (!controller.signal.aborted) setSemesterError("Could not load semesters. Please try again.");
      } finally {
        if (!controller.signal.aborted) setSemesterLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [revision]);


  useEffect(() => {
    if (!semesterId || !studentId) return;
    const controller = new AbortController();
    getTranscationByStudent(semesterId, studentId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setCourses(result.success && Array.isArray(result.data)
          ? { key, items: result.data }
          : { key, items: [], error: "Could not load your courses. Please try again." });
      })
      .catch(() => {
        if (!controller.signal.aborted) setCourses({ key, items: [], error: "Could not load your courses. Please try again." });
      });
    return () => controller.abort();
  }, [semesterId, studentId, key, revision]);

  const error = semesterError ?? currentCourses?.error;
  const loading = semesterLoading || Boolean(semesterId && studentId && !currentCourses);

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-12 pt-24 sm:px-8 sm:pt-28 lg:px-12">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <h1 className="font-montserrat text-2xl font-semibold text-slate-900 sm:text-3xl">My courses</h1>
        <DDMenuSemester
          options={listSemester}
          filter="Semester"
          icon={<BsCalendar4Range aria-hidden="true" className="h-4 w-4" />}
          currentSemester={currentSemester}
          setCurrentSemester={setCurrentSemester}
        />
      </header>
      {error ? (
        <div className="rounded-xl border border-red-100 bg-white px-6 py-10 text-center">
          <p role="alert" className="text-sm text-red-700">{error}</p>
          <button type="button" className="mt-3 rounded px-3 py-2 text-sm text-primary-binus underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus" onClick={() => { setSemesterLoading(true); setSemesterError(null); setCourses(null); setRevision((value) => value + 1); }}>Retry</button>
        </div>
      ) : loading ? (
        <p role="status" className="py-12 text-center text-sm text-slate-500">Loading your courses...</p>
      ) : currentCourses?.items.length ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {currentCourses.items.map((course: any) => (
            <Link
              key={`${course.course_code}-${course.class}`}
              href={{ pathname: "/course", query: {
                course_code: course.course_code, course_name: course.course_name ?? course.course_code,
                semester_id: semesterId, class_id: course.class,
              } }}
              className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-primary-binus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm text-slate-500">{course.course_code}</p>
                <span className="shrink-0 rounded-md bg-secondary-binus/50 px-2 py-1 text-xs text-primary-binus">{course.class}</span>
              </div>
              <h2 className="mt-3 break-words text-lg font-semibold text-slate-900">{course.course_name ?? course.course_code}</h2>
              <p className="mt-5 text-sm text-slate-600">{course.lecturer_name ?? "Lecturer not assigned"}</p>
              {course.location && <p className="mt-1 text-xs text-slate-500">{course.location}</p>}
            </Link>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <h2 className="font-medium text-slate-900">{semesterId ? "No courses in this semester" : "No semesters available yet"}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{semesterId ? "Choose another semester, or contact your administrator if a course is missing." : "Your courses will appear when your class roster is available."}</p>
        </div>
      )}
    </div>
  );
};
export default Page;
