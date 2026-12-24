"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion, useScroll } from "framer-motion";
import { CiSearch } from "react-icons/ci";
import DDMenu from "../../../components/DDMenu";
import { TbCategory2 } from "react-icons/tb";
import { IoBookOutline } from "react-icons/io5";
import { FaCode } from "react-icons/fa";
import ProjectDetailComponent from "@/app/components/explore/ProjectDetailComponent";
import ExploreComponent from "@/app/components/explore/ExploreComponent";
import {
  getAllCategory,
  getAllMajor,
  getAllProjects,
  getAllTech,
} from "./actions";
import { getAllSemester, getCurrentSemester } from "@/app/(pages)/(student)/dashboard/action";
import DDMenuSemester from "@/app/components/DDMenuSemester";
import { BsCalendar4Range } from "react-icons/bs";
import { usePageNumber } from "@/hooks/use-page-number";
import { useToast } from "@/hooks/use-toast";
import { lastPageOf } from "@/lib/listPage";
import ProjectDetailHop from "@/app/components/dashboard-hop/ProjectDetailHop";
import DashboardHopComponent from "@/app/components/dashboard-hop/DashboardHopComponent";

const Page = () => {
  const { scrollYProgress } = useScroll();
  const { toast } = useToast();
  const prevScrollYRef = useRef(0);
  const projectRequestIdRef = useRef(0);
  const [expand, setExpand] = useState(true);
  const [showDevelopers, setShowDevelopers] = useState(false);
  const [selectedDetailProject, setSelectedDetailProject] = useState<any>();
  const [categories, setCategories] = useState<{ id: number; name: string }[]>(
    []
  );
  const [search, setSearch] = useState("");
  const [majors, setMajors] = useState<{ id: number; name: string }[]>([]);
  const [techs, setTechs] = useState<{ id: number; name: string }[]>([]);
  const [project, setProject] = useState<any>();
  const [projectsKey, setProjectsKey] = useState("");
  const [projectRefreshVersion, setProjectRefreshVersion] = useState(0);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState("");
  const [selectedMajorFilter, setSelectedMajorFilter] = useState("");
  const [selectedTechnologyFilter, setSelectedTechnologyFilter] = useState("");
  const [listSemester, setListSemester] = useState<any>([]);
  const [currentSemester, setCurrentSemester] = useState<any>();
  const [semesterError, setSemesterError] = useState("");
  const [semesterRevision, setSemesterRevision] = useState(0);
  const semesterId = currentSemester?.data?.SemesterId as string | undefined;
  const selectionKey = `${selectedMajorFilter}:${semesterId ?? ""}`;
  const [selectedList, setSelectedList] = useState<"reviewed" | "not reviewed">(
    "not reviewed"
  );
  const [page, setPage, attempt] = usePageNumber([search, selectionKey, selectedList]);
  // A click on the open tab loads it again.
  const openList = (list: "reviewed" | "not reviewed") => {
    setSelectedList(list);
    setPage(1);
  };

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getAllSemester(controller.signal), getCurrentSemester(controller.signal)])
      .then(([semesters, active]) => {
        if (controller.signal.aborted) return;
        if (!semesters.success || !active.success) { setSemesterError("Could not load semesters. Please try again."); return; }
        setSemesterError("");
        setListSemester(semesters);
        const selected = active.data ?? semesters.data[0];
        const id = selected?.SemesterId ?? selected?.SemesterID;
        setCurrentSemester(id ? { data: { SemesterId: id, Description: selected.Description } } : null);
      });
    return () => controller.abort();
  }, [semesterRevision]);


  useEffect(() => {
    const fetchData = async () => {
      const resultCategory = await getAllCategory();
      if (resultCategory?.success) setCategories(resultCategory.data);

      const resultMajor = await getAllMajor();
      if (resultMajor?.success) {
        const assignedMajors = Array.isArray(resultMajor.data) ? resultMajor.data : [];
        setMajors(assignedMajors);
        setSelectedMajorFilter((selected) =>
          assignedMajors.some((major: { id: number }) => String(major.id) === selected)
            ? selected
            : assignedMajors[0] ? String(assignedMajors[0].id) : ""
        );
      }

      const resultTech = await getAllTech();
      if (resultTech?.success) setTechs(resultTech.data);
    };
    fetchData();
  }, []);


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

  const requestProjectRefresh = useCallback(() => {
    setProjectRefreshVersion((version) => version + 1);
  }, []);

  const fetchProjectData = useCallback(async () => {
    const requestId = ++projectRequestIdRef.current;
    if (!selectedMajorFilter || !semesterId) {
      return;
    }
    const resultProject = await getAllProjects(
      search,
      selectedMajorFilter,
      semesterId,
      selectedList,
      page
    );

    if (requestId !== projectRequestIdRef.current) return;
    if (!resultProject.success) {
      toast({ title: "Could not load projects", description: resultProject.message });
    } else if (page > lastPageOf(resultProject.data)) {
      setPage(lastPageOf(resultProject.data));
    } else {
      setProject({ ...resultProject.data, list: selectedList });
      setProjectsKey(selectionKey);
    }
  }, [search, selectedMajorFilter, semesterId, selectionKey, selectedList, page, setPage, toast]);

  useEffect(() => {
    fetchProjectData();
    return () => {
      projectRequestIdRef.current += 1;
    };
  }, [fetchProjectData, projectRefreshVersion, attempt]);

  const handleScrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  };

  return (
      <motion.div className="relative min-h-screen flex flex-col pt-20 sm:pt-28 xl:px-16 bg-gray-50">
      <div
        className={`bg-gray-50 fixed top-0 ${
          !showDevelopers ? "h-48 sm:h-60 lg:h-[7rem]" : "h-[7rem]"
        } w-full left-0 z-10`}
      ></div>
      {!showDevelopers && (
        <div
          className={`sticky top-20 sm:top-28 ${expand ? "" : "2xl:top-7"} z-10 w-full flex flex-col lg:flex-row justify-between items-center gap-2 sm:gap-5 px-5 sm:px-9 h-auto lg:h-[5.25rem] transition-all ease-in-out duration-300 bg-gray-50 pb-3 sm:pb-7`}
        >
          <div className="relative w-full flex justify-start items-center h-full">
            <CiSearch
              className="absolute ml-3 w-7 h-7 pr-2 border-r"
              fill="#6B7280"
            />
            <input
              type="text"
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`border ${
                expand ? "w-full" : "w-[35.5rem]"
              } h-full p-3 px-12 rounded-md`}
            />
            {majors.length > 1 && (
              <select
                aria-label="Filter by assigned major"
                value={selectedMajorFilter}
                onChange={(event) => setSelectedMajorFilter(event.target.value)}
                className="ml-3 h-full rounded-md border bg-white px-3"
              >
                {majors.map((major) => (
                  <option key={major.id} value={String(major.id)}>
                    {major.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <DDMenuSemester options={listSemester} currentSemester={currentSemester} setCurrentSemester={setCurrentSemester} filter="Semester" icon={<BsCalendar4Range className="h-4 w-4" />} />
        </div>
      )}
      {semesterError && <p role="alert" className="px-9 py-4 text-red-700">{semesterError} <button type="button" className="underline" onClick={() => setSemesterRevision((value) => value + 1)}>Retry</button></p>}
      {showDevelopers ? (
        <ProjectDetailHop
          setShowDevelopers={setShowDevelopers}
          showDevelopers={showDevelopers}
          selectedDetailProject={selectedDetailProject}
          toast={toast}
          expand={expand}
          onProjectDecisionComplete={requestProjectRefresh}
        />
      ) : (
        <DashboardHopComponent
          focusOnMount={Boolean(selectedDetailProject)}
          setShowDevelopers={setShowDevelopers}
          setSelectedDetailProject={setSelectedDetailProject}
          showDevelopers={showDevelopers}
          expand={expand}
          handleScrollToTop={handleScrollToTop}
          projects={projectsKey === selectionKey ? project : undefined}
          selectedList={selectedList}
          setSelectedList={openList}
          onPage={setPage}
        />
      )}
    </motion.div>
  );
};

export default Page;
