"use client";
import React from "react";
import { motion } from "framer-motion";
import Card from "../Card";
import PageControls from "@/app/components/PageControls";
import type { ListPage } from "@/lib/listPage";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface ExploreProps {
  setShowDevelopers: (value: boolean) => void;
  setSelectedProjectId: (value: string) => void;
  showDevelopers: boolean;
  expand: boolean;
  projects: ListPage | undefined;
  onPage: (page: number) => void;
  handleScrollToTop: () => void;
}

function ExploreComponent(props: ExploreProps) {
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
      className="relative h-full max-w-full overflow-x-clip bg-white mx-4 sm:mx-9 rounded-md flex flex-col mb-14 pb-7"
    >
      <div
        className={`w-full h-auto bg-white sticky z-10 px-5 transition-all ease-in-out duration-300 visible ${
          props.expand ? "top-[21rem] sm:top-60 lg:top-[12.25rem]" : "top-28"
        }`}
      >
        <div className="p-2 my-5 rounded-md mb-4 border">
          {props.projects?.total ?? 0} Results Found
        </div>
      </div>

      <motion.div
        className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 px-5 h-fit gap-5 md:gap-7 lg:gap-5 xl:gap-10 justify-center items-start transition-all ease-in-out duration-500 pt-36 sm:pt-14 lg:pt-3`}
        initial="hidden"
        whileInView="reveal"
        variants={charVariants}
        transition={{ staggerChildren: 0.5, duration: 1 }}
      >
        {props.projects?.items.map((project) => (
          <div key={project.id}
            role="button"
            tabIndex={0}
            aria-label={`View ${project?.projectDetail?.title ?? "project"} details`}
            className="flex justify-center items-center cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus"
            onClick={() => {
              props.setShowDevelopers(!props.showDevelopers);
              props.handleScrollToTop();
              props.setSelectedProjectId(project.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                props.setShowDevelopers(!props.showDevelopers);
                props.handleScrollToTop();
                props.setSelectedProjectId(project.id);
              }
            }}
          >
            <Card
              image={project?.projectDetail?.thumbnail}
              delay={0}
              title={project?.projectDetail?.title}
              developers={project?.projectGroups}
              classStyle="full-parent-content"
            />
          </div>
        ))}
      </motion.div>
      <PageControls
        list={props.projects}
        items="projects"
        onPage={(page) => {
          props.onPage(page);
          props.handleScrollToTop();
        }}
      />
    </motion.div>
  );
}

export default ExploreComponent;
