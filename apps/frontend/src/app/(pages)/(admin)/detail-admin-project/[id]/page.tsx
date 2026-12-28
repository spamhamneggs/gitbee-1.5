"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion, useScroll } from "framer-motion";
import { CiSearch } from "react-icons/ci";
import DDMenu from "../../../../components/DDMenu";
import { TbCategory2 } from "react-icons/tb";
import { IoBookOutline } from "react-icons/io5";
import { FaCode } from "react-icons/fa";
import ProjectDetailComponent from "@/app/components/explore/ProjectDetailComponent";
import ExploreComponent from "@/app/components/explore/ExploreComponent";
import {
  getAllCategory,
  getAllMajor,
  getAllTech,
  getProjectDetail,
  setProjectVisibility,
} from "./actions";
import DashboardHopComponent from "@/app/components/dashboard-hop/DashboardHopComponent";
import DDMenuSemester from "@/app/components/DDMenuSemester";
import { BsCalendar4Range, BsGlobe2 } from "react-icons/bs";
import ProjectDetailHop from "@/app/components/dashboard-hop/ProjectDetailHop";
import Link from "next/link";
import Image from "next/image";
import { SiGithub } from "react-icons/si";
import { IoIosArrowRoundBack, IoIosVideocam } from "react-icons/io";
import Loading from "@/app/components/Loading";
import { useParams } from "next/navigation";

const Page = () => {
  const { id } = useParams<{ id: string }>();
  const projectRequestRef = useRef(0);
  const visibilityPendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const { scrollYProgress } = useScroll();
  const prevScrollYRef = useRef(0);
  const [expand, setExpand] = useState(true);
  const [showDevelopers, setShowDevelopers] = useState(false);
  const [categories, setCategories] = useState<{ id: number; name: string }[]>(
    []
  );
  const [loading, setLoading] = useState(true);
  const [updatingVisibility, setUpdatingVisibility] = useState(false);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const [toggleStatus, setToggleStatus] = useState(-1);
  const [search, setSearch] = useState("");
  const [majors, setMajors] = useState<{ id: number; name: string }[]>([]);
  const [techs, setTechs] = useState<{ id: number; name: string }[]>([]);
  const [project, setProject] = useState<any>();
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState("");
  const [selectedMajorFilter, setSelectedMajorFilter] = useState("");
  const [selectedTechnologyFilter, setSelectedTechnologyFilter] = useState("");

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: 1 } },
  };


  useEffect(() => {
    const fetchData = async () => {
      const resultCategory = await getAllCategory();
      if (resultCategory?.success) setCategories(resultCategory.data);

      const resultMajor = await getAllMajor();
      if (resultMajor?.success) setMajors(resultMajor.data);

      const resultTech = await getAllTech();
      if (resultTech?.success) setTechs(resultTech.data);
    };
    fetchData();
  }, []);


  const fetchProjectData = useCallback(async () => {
    const requestId = ++projectRequestRef.current;
    setLoading(true);
    setError(null);
    setVisibilityError(null);
    try {
      const result = await getProjectDetail(id);
      if (requestId !== projectRequestRef.current) return;
      const saved = result?.success && Array.isArray(result.data) ? result.data[0] : null;
      if (!saved || typeof saved !== "object" || !saved.projectDetail) {
        setProject(undefined);
        setError("Project not found or could not be loaded. Please try again.");
        return;
      }
      setProject(saved);
      setToggleStatus(saved.is_disable);
    } catch {
      if (requestId === projectRequestRef.current) setError("Could not load this project. Please try again.");
    } finally {
      if (requestId === projectRequestRef.current) setLoading(false);
    }
  }, [id, setLoading, setError, setVisibilityError, setProject, setToggleStatus]);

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
    void fetchProjectData();
    return () => { projectRequestRef.current += 1; };
  }, [fetchProjectData]);



  const handleScrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  };

  const handleSetVisibility = async (isDisable: 0 | 1) => {
    if (loading || visibilityPendingRef.current) return;
    visibilityPendingRef.current = true;
    const requestId = projectRequestRef.current;
    setUpdatingVisibility(true);
    setVisibilityError(null);
    try {
      const result = await setProjectVisibility(id, isDisable);
      // Another project may have been opened in the meantime.
      if (requestId !== projectRequestRef.current) return;
      if (result?.success) await fetchProjectData();
      else setVisibilityError(result?.message ?? "Project visibility could not be updated. Please try again.");
    } catch {
      if (requestId === projectRequestRef.current) setVisibilityError("Project visibility could not be updated. Please try again.");
    } finally {
      visibilityPendingRef.current = false;
      setUpdatingVisibility(false);
    }
  };

  if (error) return <div className="px-6 pb-12 pt-28 text-center"><p role="alert">{error}</p><button type="button" className="mt-4 text-primary-binus underline" onClick={fetchProjectData}>Retry</button><Link href="/dashboard-admin" className="ml-4 text-primary-binus underline">Back to dashboard</Link></div>;
  if (loading && !project) return <p role="status" className="p-6 pt-28 text-center">Loading project...</p>;

  return (
    <motion.div className="relative min-h-screen flex flex-col pt-28 2xl:px-16 bg-gray-50">
      <div
        className={`bg-gray-50 fixed top-0 h-[7rem] w-full left-0 z-10`}
      ></div>

      <motion.div
        className="relative flex flex-col lg:flex-row justify-center items-start w-auto bg-white h-full mx-5 sm:mx-9 rounded-md px-3 lg:px-5 mb-14 pb-7 pt-3"
        initial="hidden"
        animate="visible"
        exit="hidden"
      >
        <motion.div
          className={`lg:sticky top-32 w-full md:w-[30rem] h-full py-2 opacity-100 flex flex-col sm:gap-5 transition-all ease-in-out duration-500 overflow-hidden`}
          variants={containerVariants}
        >
          <Link
            href={"/dashboard-admin"}
            className="hover:bg-gray-100 p-1.5 cursor-pointer rounded-md flex justify-start items-center w-fit "
          >
            <IoIosArrowRoundBack className="w-7 h-7" /> Back to Dashboard
          </Link>
          <h1 className="text-2xl border-t pt-5 mr-4 hidden lg:block">
            List Developers
          </h1>

          {project?.projectGroups?.map((projectGroup: any) => (
            <Link
              key={projectGroup?.student_id}
              href={{
                pathname: `/profile/${projectGroup?.student_id}`,
                query: {
                  name: projectGroup?.student_name, 
                },
              }}
              className=" hidden lg:flex justify-start items-center gap-5 border-b pb-5 mr-4 cursor-pointer"
            >
              <Image
                src="/images/1.jpg"
                width={80}
                height={80}
                alt="Student avatar"
                className="rounded-full h-20 w-20 p-1 border object-cover"
              />
              <div className="w-48">
                <h1 className="truncate font-semibold capitalize">
                  {projectGroup?.student_name.toLowerCase()}
                </h1>
                <h1 className="truncate text-sm text-gray-500">
                  {projectGroup?.student_binusian_id}
                </h1>
                <h1 className="truncate text-sm text-gray-500">
                  {projectGroup?.student_id}
                </h1>
              </div>
            </Link>
          ))}
        </motion.div>
        <motion.div
          className="relative w-full lg:border-l pl-3 flex flex-col h-fit pb-3 sm:py-3 justify-start items-start transition-all ease-in-out duration-500"
          variants={containerVariants}
        >
          <div className="w-full flex flex-col pr-2 sm:pr-5">
            <div className="w-full flex flex-col md:flex-row justify-start items-start border-b pb-5 gap-3 md:gap-0">
              <div className="sm:mx-3 flex flex-col gap-1 md:w-2/3">
                <h1 className="text-2xl sm:text-3xl font-bold">
                  {project?.projectDetail?.title}
                </h1>
                <h3 className="text-xs sm:text-sm text-gray-500">
                  By{" "}
                  {project?.projectGroups?.map((member: any, index: number) => (
                    <span key={member?.student_id} className="text-gray-500">
                      {member?.student_name}
                      {index + 1 < project?.projectGroups?.length && ", "}
                    </span>
                  ))}
                </h3>
                <div className="h-fit flex-grow my-3 md:pr-10">
                  <h1 className="text-sm sm:text-base sm:text-balance text-gray-700">
                    {project?.projectDetail?.description}
                  </h1>
                </div>
                <Link
                  href={
                    project?.projectDetail?.github_link
                      ? project?.projectDetail?.github_link
                      : "#"
                  }
                  className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
                >
                  <SiGithub fill="#EB9327" />
                  {project?.projectDetail?.github_link}
                </Link>
                <Link
                  href={
                    project?.projectDetail?.project_link
                      ? project?.projectDetail?.project_link
                      : "#"
                  }
                  className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
                >
                  <BsGlobe2 fill="#EB9327" />{" "}
                  {project?.projectDetail?.project_link}
                </Link>

                {project?.projectDetail?.video_link &&
                  project?.projectDetail?.video_link != "" && (
                    <Link
                      href={project?.projectDetail?.video_link}
                      className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
                    >
                      <IoIosVideocam fill="#EB9327" />{" "}
                      {project?.projectDetail?.video_link}
                    </Link>
                  )}
              </div>
              <div className="px-2 md:w-1/3">
                {project?.projectDetail?.thumbnail?.trim() && <Image
                  src={project.projectDetail.thumbnail.trim()}
                  width={800}
                  height={500}
                  alt="Project thumbnail"
                  unoptimized
                  className="w-full h-auto rounded-md border object-cover"
                />}
              </div>
            </div>
            <div className="w-full h-96 my-3 flex overflow-auto gap-3">
              {project?.galleries?.filter((gallery: any) => gallery?.image?.trim()).map((file: any) => (
                <Image
                  key={file?.id}
                  src={file.image.trim()}
                  width={576}
                  height={384}
                  alt="Gallery image"
                  unoptimized
                  className="h-full w-auto rounded-md border object-cover"
                />
              ))}
            </div>
            {project?.projectDetail?.documentation?.trim() && <iframe title="Project documentation" src={project.projectDetail.documentation} className="w-full h-96" />}
          </div>
          {visibilityError && <p role="alert" className="mt-4 text-sm text-red-700">{visibilityError}</p>}
          <div className="w-full h-auto flex justify-end items-center gap-5 mt-10">
            <div className="flex justify-center items-center gap-1 bg-white rounded-md border p-1">
              <button type="button" aria-pressed={toggleStatus === 0} aria-disabled={loading || updatingVisibility} aria-busy={loading || updatingVisibility}
                onClick={() => handleSetVisibility(0)}
                className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus aria-disabled:opacity-50 px-5 py-1 ${
                  toggleStatus == 0
                    ? "bg-green-500 text-white"
                    : "bg-gray-100 text-green-500"
                } cursor-pointer rounded-sm sm:text-lg`}
              >
                Show Project
              </button>
              <button type="button" aria-pressed={toggleStatus === 1} aria-disabled={loading || updatingVisibility} aria-busy={loading || updatingVisibility}
                onClick={() => handleSetVisibility(1)}
                className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus aria-disabled:opacity-50 px-5 py-1 ${
                  toggleStatus == 1
                    ? "bg-red-500 text-white"
                    : "bg-gray-100 text-red-500"
                } cursor-pointer rounded-sm sm:text-lg`}
              >
                Hide Project
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>
      {loading && <Loading />}
    </motion.div>
  );
};

export default Page;
