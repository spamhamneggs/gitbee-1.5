import Link from "next/link";
import Image from "next/image";
import React, { useEffect, useRef, useState } from "react";
import { BsGlobe2 } from "react-icons/bs";
import { motion } from "framer-motion";
import { IoIosArrowRoundBack, IoIosVideocam } from "react-icons/io";
import { SiGithub } from "react-icons/si";
import { setProjectStatus } from "@/app/(pages)/(hop)/dashboard-hop/actions";

import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

interface ProjectDetailHopProps {
  setShowDevelopers: (value: boolean) => void;
  selectedDetailProject: any;
  showDevelopers: boolean;
  expand: boolean;
  toast: any;
  onProjectDecisionComplete: () => void;
}

function ProjectDetailHop(props: ProjectDetailHopProps) {
  const [toggleStatus, setToggleStatus] = useState(-1);
  const [showConfirmFinalize, setShowConfirmFinalize] = useState(false);

  const backRef = useRef<HTMLButtonElement>(null);
  const finalizeRef = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { backRef.current?.focus(); }, []);

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: 1 } },
  };

  const confirmStatus = async () => {
    if (pendingRef.current || toggleStatus < 0) return;
    pendingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await setProjectStatus(props.selectedDetailProject?.id, toggleStatus);
      if (!result?.success) {
        setError(result?.message ?? "Project could not be finalized. Please try again.");
        return;
      }
      props.toast({
        title: "Project has been successfully finalized.",
        description: `${props.selectedDetailProject?.projectDetail?.title} has been successfully finalized`,
      });
      setShowConfirmFinalize(false);
      props.setShowDevelopers(false);
      props.onProjectDecisionComplete();
    } catch {
      setError("Project could not be finalized. Please try again.");
    } finally {
      pendingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <motion.div
      className="relative flex flex-col lg:flex-row justify-center items-start w-auto bg-white h-full mx-5 sm:mx-9 rounded-md px-5 mb-14 pb-7 pt-10 sm:pt-3"
      initial="hidden"
      animate="visible"
      exit="hidden"
    >
      <motion.div
        className={`lg:sticky top-32 sm:w-[30rem] h-full py-2 opacity-100 flex flex-col gap-5 transition-all ease-in-out duration-500 overflow-hidden`}
        variants={containerVariants}
      >
        <button ref={backRef} type="button"
          className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus hover:bg-gray-100 p-1.5 cursor-pointer rounded-md flex justify-start items-center w-fit "
          onClick={() => props.setShowDevelopers(false)}
        >
          <IoIosArrowRoundBack className="w-7 h-7" /> Back to Dashboard
        </button>
        <h1 className="text-2xl border-t pt-5 mr-4 hidden lg:block">
          List Developers
        </h1>
        {props.selectedDetailProject?.projectGroups?.map(
          (projectGroup: any) => (
            <Link
              key={projectGroup?.student_id}
              href={{
                pathname: `/profile/${projectGroup?.student_id}`,
                query: {
                  name: projectGroup?.student_name,
                },
              }}
              className="hidden lg:flex justify-start items-center gap-5 border-b pb-5 mr-4 cursor-pointer"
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
          )
        )}
      </motion.div>
      <motion.div
        className="relative w-full lg:border-l sm:pl-3 flex flex-col h-fit py-3 justify-start items-start transition-all ease-in-out duration-500"
        variants={containerVariants}
      >
        <div className="w-full flex flex-col sm:pr-5">
          <div className="w-full flex flex-col gap-4 sm:gap-0 sm:flex-row justify-start items-start border-b pb-5">
            <div className="mx-3 flex flex-col gap-1 sm:w-2/3">
              <h1 className="text-3xl font-bold">
                {props.selectedDetailProject?.projectDetail?.title}
              </h1>
              <h3 className="text-sm text-gray-500 capitalize">
                By.{" "}
                {props.selectedDetailProject?.projectGroups?.map(
                  (projectGroup: any, index: number) => (
                    <span
                      key={projectGroup?.student_id}
                      className="text-gray-500"
                    >
                      {projectGroup?.student_name.toLowerCase()}
                      {props.selectedDetailProject?.projectGroups?.length >
                      index + 1
                        ? ", "
                        : ""}{" "}
                    </span>
                  )
                )}
              </h3>
              <div className="h-fit flex-grow my-3 sm:pr-10">
                <h1 className="text-balance text-gray-700">
                  {props.selectedDetailProject?.projectDetail?.description}
                </h1>
              </div>
              <Link
                href={props.selectedDetailProject?.projectDetail?.github_link}
                className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
              >
                <SiGithub fill="#EB9327" />
                {props.selectedDetailProject?.projectDetail?.github_link}
              </Link>
              <Link
                href={props.selectedDetailProject?.projectDetail?.project_link}
                className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
              >
                <BsGlobe2 fill="#EB9327" />{" "}
                {props.selectedDetailProject?.projectDetail?.project_link}
              </Link>
              {props.selectedDetailProject?.projectDetail?.video_link &&
                props.selectedDetailProject?.projectDetail?.video_link !=
                  "" && (
                  <Link
                    href={
                      props.selectedDetailProject?.projectDetail?.video_link
                    }
                    className="flex justify-start items-center gap-2 text-sm my-1 text-primary-binus"
                  >
                    <IoIosVideocam fill="#EB9327" />{" "}
                    {props.selectedDetailProject?.projectDetail?.video_link}
                  </Link>
                )}
            </div>
            <div className="sm:w-1/3 mx-2 sm:mx-0">
              {props.selectedDetailProject?.projectDetail?.thumbnail?.trim() && <Image
                src={props.selectedDetailProject.projectDetail.thumbnail.trim()}
                width={800}
                height={500}
                alt="Project thumbnail"
                unoptimized
                className="w-full h-auto rounded-md border object-cover"
              />}
            </div>
          </div>
          <div className="w-full h-96 my-3 flex overflow-auto gap-3">
            {props.selectedDetailProject?.galleries?.filter((gallery: any) => gallery?.image?.trim()).map((gallery: any) => (
              <Image
                key={gallery?.id}
                src={gallery.image.trim()}
                width={576}
                height={384}
                alt="Gallery image"
                unoptimized
                className="h-full w-auto rounded-md border object-cover"
              />
            ))}
          </div>

          <div className="w-full">
            <p className="sm:text-lg">
              <span className="text-primary-binus">Lecturer:</span>{" "}
              <span className="text-primary-orange">
                {props.selectedDetailProject?.lecturer_id} -{" "}
                {props.selectedDetailProject?.lecturer_name}
              </span>
              <br />
              <span className="text-primary-binus">Course:</span>{" "}
              <span className="text-primary-orange">
                {props.selectedDetailProject?.projectDetail?.course_id} -{" "}
                {props.selectedDetailProject?.projectDetail?.course_name} -{" "}
                {props.selectedDetailProject?.projectDetail?.major_name}
              </span>
              <br />
              <span className="text-primary-binus">Status:</span>{" "}
              {props.selectedDetailProject?.is_disable == 1 ? (
                <span className="text-red-500">Hidden</span>
              ) : (
                <span className="text-green-500">Display</span>
              )}
              <br />
              The lecturer gave a rating of{" "}
              <span className="text-primary-orange underline">
                {props.selectedDetailProject?.assessment?.grade}
              </span>{" "}
              out of 5 <br />
              Reason: "
              <span className="text-primary-orange underline">
                {props.selectedDetailProject?.assessment?.reason}
              </span>
              "
            </p>
          </div>
        </div>
        {props.selectedDetailProject?.outstandingProject ? (
          <div className="w-full h-auto flex justify-end items-center gap-5 mt-10 sm:text-lg">
            {props.selectedDetailProject?.outstandingProject?.is_outstanding ==
            1 ? (
              <div>
                This Project is{" "}
                <span className="text-primary-orange underline">
                  outstanding
                </span>{" "}
                and been finalized at{" "}
                {new Date(
                  props.selectedDetailProject?.outstandingProject?.created_at
                ).toLocaleDateString([], {
                  day: "2-digit",
                  month: "long",
                  year: "numeric",
                })}{" "}
                {new Date(
                  props.selectedDetailProject?.outstandingProject?.created_at
                ).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
            ) : (
              <div>
                This Project is{" "}
                <span className="text-red-600 underline">not outstanding</span>{" "}
                and been finalized at{" "}
                {new Date(
                  props.selectedDetailProject?.outstandingProject?.created_at
                ).toLocaleDateString([], {
                  day: "2-digit",
                  month: "long",
                  year: "numeric",
                })}{" "}
                {new Date(
                  props.selectedDetailProject?.outstandingProject?.created_at
                ).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="w-full h-auto flex flex-col md:flex-row justify-end items-end md:items-center gap-5 mt-10">
            <div className="flex justify-center items-center gap-1 bg-white rounded-md border p-1">
              <button type="button" aria-pressed={toggleStatus === 0}
                className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus px-5 py-1 ${
                  toggleStatus == 0
                    ? "bg-red-500 text-white"
                    : "hover:bg-gray-100 text-red-500"
                } cursor-pointer rounded-sm text-sm sm:text-lg`}
                onClick={() => setToggleStatus(0)}
              >
                Not Outstanding
              </button>
              <button type="button" aria-pressed={toggleStatus === 1}
                className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus px-5 py-1 ${
                  toggleStatus == 1
                    ? "bg-primary-orange text-white"
                    : "hover:bg-gray-100 text-primary-orange"
                } cursor-pointer rounded-sm text-sm sm:text-lg`}
                onClick={() => setToggleStatus(1)}
              >
                Outstanding
              </button>
            </div>
            <button ref={finalizeRef} type="button" disabled={toggleStatus < 0}
              className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2 text-white text-sm sm:text-base  px-10 py-2 rounded-md ${
                toggleStatus == 1 || toggleStatus == 0
                  ? "cursor-pointer bg-primary-binus"
                  : "cursor-not-allowed bg-gray-500"
              }`}
              onClick={() => { setError(null); setShowConfirmFinalize(true); }}
            >
              Finalize
            </button>
          </div>
        )}
      </motion.div>
      <Dialog open={showConfirmFinalize} onOpenChange={(open) => { if (!pendingRef.current) setShowConfirmFinalize(open); }}>
        <DialogContent
          className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl"
          onEscapeKeyDown={(event) => { if (pendingRef.current) event.preventDefault(); }}
          onCloseAutoFocus={(event) => { event.preventDefault(); finalizeRef.current?.focus(); }}
        >
          <DialogTitle>{toggleStatus === 1 ? "Mark this project as outstanding?" : "Mark this project as not outstanding?"}</DialogTitle>
          <DialogDescription>This decision affects the order in which finalized projects appear.</DialogDescription>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="mt-3 flex justify-end gap-3">
            <button type="button" disabled={saving}
              className="rounded-md border px-5 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus disabled:opacity-50"
              onClick={() => setShowConfirmFinalize(false)}>
              Cancel
            </button>
            <button type="button" aria-disabled={saving} aria-busy={saving}
              className="rounded-md bg-primary-binus px-5 py-2 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2 aria-disabled:opacity-50"
              onClick={confirmStatus}>
              {saving ? "Finalizing..." : "Finalize"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}

export default ProjectDetailHop;
