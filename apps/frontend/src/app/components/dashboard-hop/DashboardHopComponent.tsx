"use client";
import React, { useCallback } from "react";
import { motion } from "framer-motion";
import Card from "../Card";
import PageControls from "@/app/components/PageControls";

interface DashboardHopProps {
  setShowDevelopers: (value: boolean) => void;
  setSelectedDetailProject: (value: any) => void;
  showDevelopers: boolean;
  expand: boolean;
  projects: any;
  selectedList: "reviewed" | "not reviewed";
  setSelectedList: (value: "reviewed" | "not reviewed") => void;
  onPage: (page: number) => void;
  handleScrollToTop: () => void;
  focusOnMount: boolean;
}

function DashboardHopComponent(props: DashboardHopProps) {
  const reviewed = props.selectedList === "reviewed";
  // Until the selected list is there, the counts stay but the earlier list's projects don't.
  const shownProjects =
    props.projects?.list === props.selectedList ? props.projects : undefined;
  const focusStatus = useCallback((node: HTMLButtonElement | null) => {
    if (props.focusOnMount) node?.focus();
  }, [props.focusOnMount]);
  const charVariants = {
    hidden: { opacity: 0 },
    reveal: { opacity: 1 },
  };

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0 },
        show: { opacity: 1 },
      }}
      initial="hidden"
      animate="show"
      className="relative h-full bg-white mx-5 sm:mx-9 rounded-md flex flex-col mb-14 pb-7"
    >
      <div
        className={`w-full h-auto bg-white sticky z-10 px-5 transition-all ease-in-out duration-0 visible ${
          props.expand ? "top-48 sm:top-64 lg:top-[12.25rem]" : "top-48 sm:top-64 lg:top-28"
        }`}
      >
        <div role="group" aria-label="Review status" className="p-1 rounded-md my-4 border flex justify-around items-center gap-3">
          <button ref={reviewed ? focusStatus : null} type="button" aria-pressed={reviewed}
            className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus w-1/2  ${
              reviewed
                ? "bg-primary-binus text-white"
                : "bg-transparent hover:bg-gray-100"
            } text-sm  sm:text-base rounded-sm text-center py-1 cursor-pointer`}
            onClick={() => props.setSelectedList("reviewed")}
          >
            Reviewed{" "}
            <span
              className={`${
                reviewed
                  ? " bg-white text-primary-binus"
                  : "bg-primary-binus text-white"
              } ml-1 px-1 rounded-sm text-xs sm:text-sm`}
            >
              {props.projects?.["count reviewed"]}
            </span>
          </button>
          <button ref={reviewed ? null : focusStatus} type="button" aria-pressed={!reviewed}
            className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus w-1/2 text-sm  sm:text-base rounded-sm text-center py-1 cursor-pointer ${
              !reviewed
                ? "bg-primary-binus text-white"
                : "bg-transparent hover:bg-gray-100"
            }`}
            onClick={() => props.setSelectedList("not reviewed")}
          >
            Not Yet Review{" "}
            <span
              className={`${
                !reviewed
                  ? " bg-white text-primary-binus"
                  : "bg-primary-binus text-white"
              } ml-1 px-1 rounded-sm text-xs sm:text-sm`}
            >
              {props.projects?.["count not reviewed"]}
            </span>
          </button>
        </div>
      </div>

      <motion.div
        className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 px-5 h-fit gap-5 md:gap-7 lg:gap-5 xl:gap-10 justify-center items-start transition-all ease-in-out duration-500 pt-4 sm:pt-0 lg:pt-3`}
        initial="hidden"
        whileInView="reveal"
        variants={charVariants}
        transition={{ staggerChildren: 0.5, duration: 1 }}
      >
        {shownProjects?.items.map((project: any) => (
          <div
            key={project.id}
            role="button" tabIndex={0} aria-label={`View ${project.projectDetail?.title} details`}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.currentTarget.click(); } }}
            className="flex justify-center items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus"
            onClick={() => {
              props.setShowDevelopers(!props.showDevelopers);
              props.setSelectedDetailProject(project);
              props.handleScrollToTop();
            }}
          >
            <Card
              image={project?.projectDetail?.thumbnail}
              delay={0}
              title={project?.projectDetail?.title}
              developers={project?.projectGroups}
            />
          </div>
        ))}
      </motion.div>
      <PageControls
        list={shownProjects}
        items="projects"
        onPage={(page) => {
          props.onPage(page);
          props.handleScrollToTop();
        }}
      />
    </motion.div>
  );
}

export default DashboardHopComponent;
