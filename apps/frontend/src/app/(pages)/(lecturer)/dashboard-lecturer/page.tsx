"use client";
import React, { useEffect, useRef, useState } from "react";
import { motion, useScroll } from "framer-motion";
import DDMenu from "@/app/components/DDMenu";
import { BsCalendar4Range } from "react-icons/bs";
import DDMenuSemester from "@/app/components/DDMenuSemester";
import Card from "@/app/components/Card";
import Link from "next/link";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import DDMenuCourses from "@/app/components/DDMenuCourses";
import {
  getCoursesByLecturer,
  getTranscationByLecturer,
} from "./action";
import { getAllSemester, getCurrentSemester } from "@/app/(pages)/(student)/dashboard/action";
import { useAuth } from "@/app/context/AuthContext";
import Loading from "@/app/components/Loading";

const Page = () => {
  const { session } = useAuth();
  const { scrollYProgress } = useScroll();
  const prevScrollYRef = useRef(0);
  const [expand, setExpand] = useState(true);
  const [listSemester, setListSemester] = useState<any>([]);
  const [currentSemester, setCurrentSemester] = useState<any>();
  const [semesterLoading, setSemesterLoading] = useState(true);
  const [semesterError, setSemesterError] = useState("");
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; transactions: any[]; categories: any[]; error?: string } | null>(null);

  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState("");
  const semesterId = currentSemester?.data?.SemesterId as string | undefined;
  const lecturerId = session?.nim;
  const key = JSON.stringify([semesterId, lecturerId, selectedCategoryFilter]);
  const currentResult = result?.key === key ? result : null;
  const transactions = currentResult?.transactions ?? [];
  const categories = currentResult?.categories ?? [];
  const loading = semesterLoading || Boolean(semesterId && lecturerId && !currentResult);
  const error = semesterError || currentResult?.error;

  useEffect(() => {
    const handleScroll = (currentScrollY: number) => {
      if (currentScrollY < 0.1) setExpand(true);
      else if (currentScrollY > prevScrollYRef.current) setExpand(false);
      else if (currentScrollY < prevScrollYRef.current) setExpand(true);

      if (
        currentScrollY - prevScrollYRef.current > 0.15 ||
        currentScrollY - prevScrollYRef.current < -0.15
      ) {
        prevScrollYRef.current = currentScrollY;
      }
    };

    const mediaQuery = window.matchMedia("(max-width: 1535px)");

    const scrollListener = () => {
      if (!mediaQuery.matches) {
        scrollYProgress.onChange(handleScroll);
      }
    };

    scrollListener();

    const resizeListener = () => {
      scrollListener();
    };
    window.addEventListener("resize", resizeListener);

    return () => {
      window.removeEventListener("resize", resizeListener);
      scrollYProgress.clearListeners();
    };
  }, [scrollYProgress]);


  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const [semesters, active] = await Promise.all([getAllSemester(controller.signal), getCurrentSemester(controller.signal)]);
        if (controller.signal.aborted) return;
        if (!semesters.success || !active.success) { setSemesterError("Could not load semesters. Please try again."); return; }
        setListSemester(semesters);
        const selected = active.data ?? semesters.data[0];
        const id = selected?.SemesterId ?? selected?.SemesterID;
        setCurrentSemester(id ? { data: { SemesterId: id, Description: selected.Description } } : null);
      } finally {
        if (!controller.signal.aborted) setSemesterLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!semesterId || !lecturerId) return;
    const controller = new AbortController();
    Promise.all([
      getTranscationByLecturer(semesterId, lecturerId, selectedCategoryFilter, controller.signal),
      getCoursesByLecturer(semesterId, lecturerId, controller.signal),
    ]).then(([classes, courses]) => {
      if (controller.signal.aborted) return;
      setResult(classes?.success && courses?.success && Array.isArray(classes.data) && Array.isArray(courses.data)
        ? { key, transactions: classes.data, categories: courses.data }
        : { key, transactions: [], categories: [], error: "Could not load your classes. Please try again." });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, transactions: [], categories: [], error: "Could not load your classes. Please try again." });
    });
    return () => controller.abort();
  }, [semesterId, lecturerId, selectedCategoryFilter, key, revision]);

  return (
    <motion.div className="relative min-h-screen flex flex-col justify-start items-center px-5 sm:px-10 xl:px-[6.25rem] ">
      <div
        className={`fixed top-0 w-full flex justify-center items-center transition-all ease-in-out duration-300 px-5 sm:px-10 xl:px-24 z-20 ${
          expand ? "pt-24" : "pt-10"
        } bg-gray-50`}
      >
        <div className="w-full border-b flex flex-nowrap justify-between items-start sm:items-center pb-3">
          <div className={`px-1 ${expand ? "w-1/2" : "w-[calc(50%-5rem)]"}`}>
            <h1 className="font-montserrat text-xl sm:text-3xl font-semibold text-primary-binus">
              My Classes
            </h1>
          </div>
          <div
            className={`${
              expand ? "w-0" : "w-40"
            } transition-all ease-in-out duration-700 bg-transparent h-2 mx-2`}
          ></div>
          <div
            className={` ${
              expand ? "w-1/2" : "w-[calc(50%-5rem)]"
            } flex justify-end items-center`}
          >
            {" "}
            <DDMenuSemester
              options={listSemester}
              filter="Semester"
              icon={<BsCalendar4Range className="w-3 h-3 sm:w-4 sm:h-4" />}
              currentSemester={currentSemester}
              setCurrentSemester={(value: { data: { SemesterId: string; Description?: string } }) => { setSelectedCategoryFilter(""); setCurrentSemester(value); }}
            />
          </div>
        </div>
      </div>
      <div className="w-full mt-44 flex flex-col justify-start items-start gap-3">
        <DDMenuCourses key={semesterId}
          options={categories}
          filter="All Courses"
          setSelectedValue={setSelectedCategoryFilter}
          icon={<BsCalendar4Range className="w-4 h-4" />}
        />
        {error && <p role="alert" className="py-4 text-red-700">{error} <button type="button" className="underline" onClick={() => { setSemesterError(""); setSemesterLoading(true); setResult(null); setRevision((value) => value + 1); }}>Retry</button></p>}
        {loading && <p role="status" className="py-4 text-slate-500">Loading your classes...</p>}
        <div className="w-full bg-white shadow-md rounded-md">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-start">Class ID</TableHead>
                <TableHead className="text-center">Course ID</TableHead>
                <TableHead className="text-center">Course Name</TableHead>
                <TableHead className="text-center">Start Correction</TableHead>
                <TableHead className="text-center">End Correction</TableHead>
                <TableHead className="text-center">Student</TableHead> 
                <TableHead className="text-center">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transactions?.map((transaction: any, index: number) => (
                <TableRow
                  key={`${transaction?.lecturer_code}-${transaction?.course_code}-${transaction?.class}`}
                >
                  <TableCell className="text-start font-medium">
                    {transaction?.class}
                  </TableCell>
                  <TableCell className="text-center">
                    {transaction?.course_code}
                  </TableCell>
                  <TableCell className="text-center">
                    {transaction?.course_name}
                  </TableCell>
                  <TableCell className="text-center"> - </TableCell>
                  <TableCell className="text-center"> - </TableCell>
                  <TableCell className="text-center"> {transaction?.total_students} </TableCell> 
                  <TableCell className="text-center">
                    <Link
                      href={{
                        pathname: `/course-lecturer`,
                        query: {
                          course_code: transaction?.course_code,
                          course_name: transaction?.course_name,
                          semester_id: currentSemester?.data?.SemesterId,
                          class_id: transaction?.class,
                        },
                      }}
                      className="bg-primary-binus px-2 py-1 text-white rounded-md"
                    >
                      Detail
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!loading && !error && transactions.length === 0 && (
            <div className="w-full text-center py-5 text-gray-500">
              {semesterId ? "No classes in this semester" : "No semesters available yet"}
            </div>
          )}
        </div>
      </div>


    </motion.div>
  );
};

export default Page;
