import Link from "next/link";
import Image from "next/image";
import React, { useEffect, useState } from "react";
import { BsGlobe2 } from "react-icons/bs";
import { motion } from "framer-motion";
import { IoIosArrowRoundBack, IoIosVideocam } from "react-icons/io";
import { SiGithub } from "react-icons/si";
import { getProjectById } from "@/app/(pages)/explore/actions";
import { useAuth } from "@/app/context/AuthContext";

interface ProjectDetailProps {
  selectedProjectId: string;
  setSelectedProjectId: (value: string) => void;
  setShowDevelopers: (value: boolean) => void;
  showDevelopers: boolean;
  expand: boolean;
}

function ProjectDetailComponent(props: ProjectDetailProps) {
  const { session } = useAuth();
  const [result, setResult] = useState<{ id: string; project: any; error?: string } | null>(null);
  const detailProject = result?.id === props.selectedProjectId ? result.project : undefined;
  const loadError = result?.id === props.selectedProjectId ? result.error : undefined;
  const containerVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: 1 } },
  };

  useEffect(() => {
    let cancelled = false;
    const id = props.selectedProjectId;
    getProjectById(id).then((response) => {
      if (cancelled) return;
      const project = response.success && Array.isArray(response.data) ? response.data[0] : null;
      setResult(project
        ? { id, project }
        : { id, project: null, error: response.success ? "This project is no longer available." : response.message });
    }).catch(() => {
      if (!cancelled) setResult({ id, project: null, error: "Could not load project details. Return to Explore and try again." });
    });
    return () => { cancelled = true; };
  }, [props.selectedProjectId]);

  if (!detailProject) {
    return (
      <div className="mx-4 mb-14 rounded-xl border border-slate-200 bg-white p-6 sm:mx-9">
        <button type="button" className="mb-6 rounded text-sm text-primary-binus underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus" onClick={() => { props.setShowDevelopers(false); props.setSelectedProjectId(""); }}>Back to Explore</button>
        <p role={loadError ? "alert" : "status"} className="text-sm text-slate-600">{loadError ?? "Loading project details..."}</p>
      </div>
    );
  }

  return (
    <motion.div
      className="relative flex justify-center items-start w-auto bg-white h-full mx-9 rounded-md px-5 mb-14 pb-7 pt-3"
      initial="hidden"
      animate="visible"
      exit="hidden"
    >
      <motion.div
        className={`sticky ${
          props.expand ? "top-52" : "top-32"
        } w-[30rem] h-full py-2 opacity-100 flex flex-col gap-5 transition-all ease-in-out duration-500 overflow-hidden`}
        variants={containerVariants}
      >
        {detailProject?.projectGroups?.map((student: any) => {
          const canViewPortfolio =
            session?.activeRole === "Student" && session.nim === student?.student_id;
          const developer = (
            <>
              <Image
                src="/images/1.jpg"
                width={80}
                height={80}
                alt="Student avatar"
                className="rounded-full h-20 w-20 p-1 border object-cover"
              />
              <div className="w-48">
                <h1 className="truncate font-semibold capitalize">
                  {student?.student_name.toLowerCase()}
                </h1>
                <h1 className="truncate text-sm text-gray-500">
                  {student?.student_id}
                </h1>
                <h1 className="truncate text-sm text-gray-500">
                  Computer Science
                </h1>
              </div>
            </>
          );
          const className =
            "flex justify-start items-center gap-5 border-b pb-5 mr-4";
          return canViewPortfolio ? (
            <Link
              key={student?.student_id}
              href={{
                pathname: `/profile/${student?.student_id}`,
                query: { name: student?.student_name },
              }}
              className={`${className} cursor-pointer`}
            >
              {developer}
            </Link>
          ) : (
            <div key={student?.student_id} className={className}>
              {developer}
            </div>
          );
        })}
      </motion.div>
      <motion.div
        className="relative w-full border-l pl-3 flex h-fit py-3 justify-start items-start transition-all ease-in-out duration-500"
        variants={containerVariants}
      >
        <div
          className="hover:bg-gray-100 p-1.5 cursor-pointer rounded-full"
          onClick={() => {
            props.setShowDevelopers(false), props.setSelectedProjectId("");
          }}
        >
          <IoIosArrowRoundBack className="w-7 h-7" />
        </div>
        <div className="w-full flex flex-col pr-5">
          <div className="w-full flex justify-start items-start border-b pb-5">
            <div className="mx-3 flex flex-col gap-1 w-2/3">
              <h1 className="text-3xl font-bold">
                {detailProject?.projectDetail?.title}
              </h1>
              <h3 className="text-sm text-gray-500">
                By {detailProject.projectGroups?.map((member: any) => member.student_name).join(", ")}
              </h3>
              <div className="h-fit flex-grow my-3 pr-10">
                <h1 className="text-balance text-gray-700">
                  {detailProject?.projectDetail?.description}
                </h1>
              </div>
              {session && session?.activeRole != "Student" && detailProject?.projectDetail?.github_link && (
                <Link
                  href={
                    detailProject?.projectDetail?.github_link
                      ? detailProject?.projectDetail?.github_link
                      : ""
                  }
                  className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
                >
                  <SiGithub fill="#EB9327" />
                  {detailProject?.projectDetail?.github_link}
                </Link>
              )}
              {detailProject?.projectDetail?.project_link && <Link
                href={
                  detailProject?.projectDetail?.project_link
                    ? detailProject?.projectDetail?.project_link
                    : ""
                }
                className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
              >
                <BsGlobe2 fill="#EB9327" />{" "}
                {detailProject?.projectDetail?.project_link}
              </Link>}

              {detailProject?.projectDetail?.video_link &&
                detailProject?.projectDetail?.video_link != "" && (
                  <Link
                    href={detailProject?.projectDetail?.video_link}
                    className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
                  >
                    <IoIosVideocam fill="#EB9327" />{" "}
                    {detailProject?.projectDetail?.video_link}
                  </Link>
                )}
            </div>
            <div className="w-1/3">
              {detailProject?.projectDetail?.thumbnail?.trim() && <Image
                src={detailProject.projectDetail.thumbnail.trim()}
                width={800}
                height={500}
                alt="Project thumbnail"
                unoptimized
                className="w-full h-auto rounded-md border object-cover"
              />}
            </div>
          </div>
          <div className="w-full h-96 my-3 flex overflow-auto gap-3 pb-2">
            {detailProject?.galleries?.filter((gallery: any) => gallery?.image?.trim()).map((gallery: any) => (
              <Image
                key={gallery?.id}
                src={gallery.image.trim()}
                width={576}
                height={384}
                alt="Gallery image"
                unoptimized
                className="h-full w-auto rounded-md border-2 object-cover"
              />
            ))}
          </div>

          {session && session?.activeRole != "Student" && detailProject?.projectDetail?.documentation?.trim() && (
            <Link
              href={
                detailProject?.projectDetail?.documentation
                  ? detailProject?.projectDetail?.documentation
                  : ""
              }
              className="mt-10 w-96 truncate"
            >
              Download PDF File
            </Link>
          )}
          {session && session?.activeRole != "Student" && detailProject?.projectDetail?.documentation?.trim() && (
            <iframe
              title="Project documentation"
              src={
                detailProject?.projectDetail?.documentation
                  ? detailProject?.projectDetail?.documentation
                  : ""
              }
              className="w-full h-96"
            />
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

export default ProjectDetailComponent;
