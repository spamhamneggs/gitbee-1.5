"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion, useScroll } from "framer-motion";
import { FaEye, FaEyeSlash } from "react-icons/fa";
import { FaCheck } from "react-icons/fa";
import { IoIosArrowRoundBack } from "react-icons/io";
import Link from "next/link";
import { Rating, RatingItem } from "@/components/ui/rating";
import { LiaStarSolid } from "react-icons/lia";
import { RiStarSLine } from "react-icons/ri";
import { MdDelete } from "react-icons/md";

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
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import PopUpInsert from "@/app/components/course/PopUpInsert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SiGithub } from "react-icons/si";
import { BsGlobe2 } from "react-icons/bs";
import PreviewDetailComponent from "@/app/components/course-lecturer/PreviewDetailComponent";
import HiddenNote from "@/app/components/HiddenNote";
import { StarIcon } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import ConfirmationFinalized from "@/app/components/course-lecturer/ConfirmationFinalized";
import {
  correctProjectGrade,
  deleteGroup,
  finalizeClassProject,
  getAllGroupByClass,
} from "./actions";
import { useToast } from "@/hooks/use-toast";
import Loading from "@/app/components/Loading";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/app/context/AuthContext";

interface Status {
  id: number;
  created_at: string;
}

const Page = () => {
  const { session } = useAuth();
  const searchParams = useSearchParams();
  const course_code = searchParams.get("course_code");
  const course_name = searchParams.get("course_name");
  const semester_id = searchParams.get("semester_id");
  const class_id = searchParams.get("class_id");
  const { scrollYProgress } = useScroll();
  const prevScrollYRef = useRef(0);
  const { toast } = useToast();
  const [expand, setExpand] = useState(true);
  const [loading, setLoading] = useState(false);
  const [groupsClassData, setGroupsClassData] = useState<any>([]);
  // By project id, so what the lecturer typed survives a reload after a
  // refused finalize or a deleted group.
  const [ratings, setRatings] = useState<Record<number, number>>({});
  const [reasons, setReasons] = useState<Record<number, string>>({});
  // The version of each project the lecturer has had a chance to look at: the
  // ones on the page when it opened, and any they previewed since.
  const [seenVersions, setSeenVersions] = useState<Record<number, number>>({});
  const [status, setStatus] = useState<Status>({ id: 0, created_at: "" });
  const [showPreviewDetailProject, setShowPreviewDetailProject] =
    useState(false);
  const [showConfirmationFinalized, setShowConfirmationFinalized] =
    useState(false);

  const [selectedPreviewProject, setSelectedPreviewProject] = useState<any>();
  // The graded project whose grade the lecturer is correcting, one at a time.
  // `version` is the one the form started from, or last caught up with: the
  // save sends it, so a grade changed since then is refused, not replaced.
  const [correction, setCorrection] = useState<{
    projectId: number;
    version: number;
    grade: number;
    reason: string;
    /** Set when a reload brought a grade saved by someone else. */
    changedTo?: { grade: number; reason: string };
  } | null>(null);

  const startCorrection = (project: any) =>
    setCorrection({
      projectId: project.id,
      version: project.projectDetail?.version,
      grade: project.assessment.grade,
      reason: project.assessment.reason ?? "",
    });

  const ratingOf = (project: any): number => ratings[project.id] ?? 1;

  // Projects still waiting for a grade (status 1, Submitted), wherever they
  // are in the list: a group can upload after the class was finalized.
  // Finalizing grades only these.
  const ungradedProjects: any[] = (groupsClassData?.updatedProjects ?? []).filter(
    (project: any) => project.projectDetail?.status_id === 1
  );

  // A reload can bring in a version the lecturer hasn't seen, and grading it
  // would then be accepted. Say so until they open its preview.
  const uploadNote = (project: any): string => {
    const seen = seenVersions[project.id];
    if (project.assessment || seen === project.projectDetail?.version) return "";
    return `Uploaded ${seen === undefined ? "" : "again "}after you opened this page. Check its preview.`;
  };

  const fetchData = useCallback(async (opening = false) => {
    setLoading(true);
    const resultAllGroupsData = await getAllGroupByClass(
      semester_id ? semester_id : "",
      course_code ? course_code : "",
      class_id ? class_id : ""
    );
    setGroupsClassData(resultAllGroupsData?.data);
    // An open correction whose project was graded again since (by another
    // lecturer, or in another tab) shows that grade, and the next save
    // replaces it knowingly. One that left Graded (the SCC reviewed it) closes.
    // Only a grading changes a Graded project's version.
    setCorrection((current) => {
      if (!current) return current;
      const project = (resultAllGroupsData?.data?.updatedProjects ?? []).find(
        (candidate: any) => candidate.id === current.projectId
      );
      if (!project?.assessment || project.projectDetail?.status_id !== 2) return null;
      if (project.projectDetail.version === current.version) return current;
      return {
        ...current,
        version: project.projectDetail.version,
        changedTo: {
          grade: project.assessment.grade,
          reason: project.assessment.reason ?? "",
        },
      };
    });
    if (opening) {
      setSeenVersions(
        Object.fromEntries(
          (resultAllGroupsData?.data?.updatedProjects ?? []).map(
            (project: any) => [project.id, project.projectDetail?.version]
          )
        )
      );
    }

    setStatus({
      id: resultAllGroupsData?.data?.updatedProjects[0]?.projectDetail
        ?.status_id,
      // The class row's time, not a project's: grading a late upload doesn't move it.
      created_at: resultAllGroupsData?.data?.finalizedAt,
    });

    setLoading(false);
  }, [semester_id, course_code, class_id]);

  const handleFinalize = async () => {
    setLoading(true);

    for (const project of ungradedProjects) {
      const grade = ratingOf(project);
      const reason = reasons[project.id];

      if (grade > 3 && (!reason || reason.trim() === "")) {
        toast({
          title: "Oops! Something went wrong!",
          description: `Your above 3 rating projects must have a reason`,
        });
        setLoading(false);
        return;
      }
    }

    const assessments = ungradedProjects.map(
      (project: any) => ({
        project_id: String(project.id),
        // The version this page shows, so a project resubmitted since it
        // loaded is refused instead of graded unseen.
        version: project.projectDetail?.version,
        grade: ratingOf(project),
        // The field is hidden at 3 stars or less, so its text isn't sent.
        reason: ratingOf(project) > 3 ? reasons[project.id] ?? "" : "",
      })
    );

    const payloadData = {
      semester_id: semester_id ? semester_id : "",
      course_id: course_code ? course_code : "",
      class: class_id ? class_id : "",
      lecturer_id: session?.nim ? session?.nim : "",
      assessments: assessments,
    };

    const resultFinalize = await finalizeClassProject(
      payloadData.semester_id,
      payloadData.course_id,
      payloadData.class,
      payloadData.lecturer_id,
      payloadData.assessments
    );

    if (resultFinalize?.success) {
      toast({
        title: "Your Class has been successfully finalized.",
        description: `${payloadData.class} has been successfully finalized`,
      });
    } else {
      toast({
        title: "Oops! Something went wrong!",
        description:
          resultFinalize?.message ||
          `${payloadData.class} hasn't successfully finalized. You can try again later`,
      });
    }

    fetchData();
    setLoading(false);
    setShowConfirmationFinalized(false);
  };

  const handleSaveCorrection = async (project: any) => {
    if (!correction || correction.projectId !== project.id) return;
    if (correction.grade > 3 && correction.reason.trim() === "") {
      toast({
        title: "Oops! Something went wrong!",
        description: "A rating above 3 must have a reason",
      });
      return;
    }

    setLoading(true);
    const result = await correctProjectGrade(
      semester_id ? semester_id : "",
      course_code ? course_code : "",
      class_id ? class_id : "",
      session?.nim ? session?.nim : "",
      {
        project_id: String(project.id),
        // The form's version, not the latest reload's: refused if another
        // grading or the SCC review got there since the lecturer last saw it.
        version: correction.version,
        grade: correction.grade,
        // The field is hidden at 3 stars or less, so its text isn't sent.
        reason: correction.grade > 3 ? correction.reason : "",
      }
    );

    if (result?.success) {
      toast({
        title: "Grade corrected.",
        description: `Group ${project.projectDetail?.group} now has ${correction.grade} of 5`,
      });
      setCorrection(null);
    } else {
      // Keep what the lecturer typed; the reload shows the grade saved since,
      // or closes the form if the SCC has reviewed the project.
      toast({
        title: "Oops! Something went wrong!",
        description: result?.message || "The grade wasn't changed. You can try again later",
      });
    }
    await fetchData();
  };

  useEffect(() => {
    fetchData(true);
  }, [fetchData]);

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

  const handleDeleteGroup = async (group: string) => {
    const result = await deleteGroup(
      semester_id ? semester_id : "",
      course_code ? course_code : "",
      class_id ? class_id : "",
      group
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

  return (
    <motion.div className="relative min-h-screen flex flex-col justify-start items-center px-5 sm:px-10 xl:px-[6.25rem] ">
      <div
        className={`fixed top-0 w-full flex justify-center items-center transition-all ease-in-out duration-300 px-5 sm:px-10 xl:px-24 z-10 pb-5 ${
          expand ? "pt-24" : "pt-10"
        } bg-gray-50`}
      >
        <div className="w-full border-b flex justify-between items-center pb-3">
          <div
            className={`px-1 ${expand ? "lg:w-1/2" : "lg:w-[calc(50%-5rem)]"}`}
          >
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink
                    href="/dashboard-lecturer"
                    className="relative text-primary-binus hover:text-primary-binus after:absolute after:bottom-0 after:left-0 after:w-0 hover:after:w-full after:h-px after:bg-primary-orange after:transition-all after:duration-300"
                  >
                    Dashboard
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage
                    className={`${
                      showPreviewDetailProject
                        ? "text-primary-binus"
                        : "text-primary-orange"
                    }`}
                  >
                    {class_id ? class_id : "".toUpperCase()} -{" "}
                    {course_name ? course_name : ""}
                  </BreadcrumbPage>
                </BreadcrumbItem>
                {showPreviewDetailProject && <BreadcrumbSeparator />}
                {showPreviewDetailProject && (
                  <BreadcrumbItem>
                    <BreadcrumbPage className="text-primary-orange">
                      Preview Group
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                )}
              </BreadcrumbList>
            </Breadcrumb>
          </div>
          <div
            className={`${
              expand ? "w-0" : "w-40"
            } transition-all ease-in-out duration-700 bg-transparent h-2 mx-2`}
          ></div>
          <div
            className={` ${
              expand ? "lg:w-1/2" : "lg:w-[calc(50%-5rem)]"
            } flex justify-end items-center`}
          >
            <div className="bg-secondary-binus text-sm font-semibold rounded-md px-2 ">
              {course_code ? course_code : ""}
            </div>
          </div>
        </div>
      </div>
      {!showPreviewDetailProject && (
        <div className="h-fit w-full pt-44 sm:pt-36 pb-10 flex flex-col gap-5">
          <div className="flex justify-between items-end">
            <div>
              <h1 className="">
                <span className="text-primary-binus font-semibold">Class:</span>{" "}
                {class_id ? class_id : "".toUpperCase()}
              </h1>
              <h1 className="">
                <span className="text-primary-binus font-semibold">
                  Course:
                </span>{" "}
                {course_code ? course_code : ""} -{" "}
                {course_name ? course_name : ""}
              </h1>
              <h1 className="">
                <span className="text-primary-binus font-semibold">
                  Start Date Correction:
                </span>{" "}
                -
              </h1>
              <h1 className="">
                <span className="text-primary-binus font-semibold">
                  End Date Correction:
                </span>{" "}
                -
              </h1>
              <h1 className="">
                <span className="text-primary-binus font-semibold">
                  Group Created:
                </span>{" "}
                {groupsClassData?.countStudentSubmitted}/{groupsClassData?.totalStudents} Student
              </h1>
              <h1 className="">
                <span className="text-primary-binus font-semibold">
                  Project Submitted:
                </span>{" "}
                {groupsClassData?.updatedProjects?.length}/
                {groupsClassData?.updatedProjects?.length +
                  groupsClassData?.sortedGroups?.length}{" "}
                Submitted
              </h1>
              <h1 className="">
                <span className="text-primary-binus font-semibold">
                  Status:
                </span>{" "}
                {ungradedProjects.length > 0 ? (
                  <span className="text-red-500 font-semibold">
                    Not Yet Graded
                  </span>
                ) : status.id == 2 ? (
                  <span className="text-purple-500 font-semibold">
                    Finalized
                  </span>
                ) : status.id == 3 ? (
                  <span className="text-primary-binus font-semibold">
                    Reviewed By HOP
                  </span>
                ) : null}
              </h1>
            </div>
            <div>
              {ungradedProjects.length > 0 ? (
                <button
                  className="bg-purple-600 text-white px-4 py-2 rounded-md flex justify-center items-center gap-2"
                  onClick={() => setShowConfirmationFinalized(true)}
                >
                  <FaCheck fill="white" /> Finalized
                </button>
              ) : status.id == 2 ? (
                <p>
                  Finalized At:{" "}
                  {status?.created_at
                    ? new Date(status.created_at).toLocaleString("en-US", {
                        year: "numeric",
                        month: "long",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      })
                    : "N/A"}
                </p>
              ) : null}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 justify-center items-start w-full place-items-stretch">
            {groupsClassData?.updatedProjects?.map(
              (groupDetail: any) => (
                <div
                  className="w-full h-fit overflow-y-auto shadow-xl border rounded-xl p-5"
                  key={groupDetail?.projectDetail?.group}
                >
                  <div className="w-full flex justify-between items-center">
                    <h1 className="text-xl">
                      Group {groupDetail?.projectDetail?.group}
                    </h1>
                    <button
                      className="bg-primary-binus text-white px-2 py-1 rounded-md flex justify-center items-center gap-1"
                      onClick={() => {
                        setShowPreviewDetailProject(true);
                        setSelectedPreviewProject(groupDetail);
                        setSeenVersions((seen) => ({
                          ...seen,
                          [groupDetail.id]: groupDetail.projectDetail?.version,
                        }));
                      }}
                    >
                      <FaEye fill="white" /> Preview
                    </button>
                  </div>
                  <HiddenNote project={groupDetail} />
                  {uploadNote(groupDetail) && (
                    <p className="mt-1 text-sm font-semibold text-red-500">
                      {uploadNote(groupDetail)}
                    </p>
                  )}
                  <div className="h-52 flex flex-col justify-start items-start mt-2">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="">NO</TableHead>
                          <TableHead className="">NIM</TableHead>
                          <TableHead className="">NAME</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {groupDetail?.projectGroups?.map(
                          (student: any, index: number) => (
                            <TableRow key={student?.student_id}>
                              <TableCell className="font-medium text-center">
                                {index + 1}
                              </TableCell>
                              <TableCell className="">
                                {student?.student_id}
                              </TableCell>
                              <TableCell className=" truncate">
                                {student?.student_name}
                              </TableCell>
                            </TableRow>
                          )
                        )}
                      </TableBody>
                    </Table>
                  </div>
                  {correction &&
                  correction.projectId === groupDetail?.id &&
                  groupDetail?.assessment &&
                  groupDetail?.projectDetail?.status_id === 2 ? (
                    <div className="w-full flex flex-col gap-3 border-t pt-3 min-h-[6rem]">
                      {correction.changedTo && (
                        <p role="status" className="text-sm font-semibold text-red-500">
                          Graded again since you opened this: now{" "}
                          {correction.changedTo.grade} of 5
                          {correction.changedTo.grade > 3 &&
                          correction.changedTo.reason
                            ? ` ("${correction.changedTo.reason}")`
                            : ""}
                          . Save Grade replaces it.
                        </p>
                      )}
                      <div className="w-full flex justify-between items-end gap-5">
                        <div className="w-1/2">
                          {correction.grade > 3 && (
                            <Label className="text-lg">Reason:</Label>
                          )}
                          {correction.grade > 3 && (
                            <Textarea
                              aria-label={`Reason for Group ${groupDetail?.projectDetail?.group}`}
                              onChange={(event) => {
                                const reason = event.target.value;
                                setCorrection((current) =>
                                  current && { ...current, reason }
                                );
                              }}
                              value={correction.reason}
                              maxLength={4000}
                              className="w-auto"
                              placeholder="Reason will be deliver to SCC & HoP"
                            />
                          )}
                        </div>
                        <div className="w-1/2 flex flex-col justify-end items-end text-primary-binus  cursor-pointer">
                          <Rating
                            value={correction.grade}
                            onValueChange={(newRating) =>
                              setCorrection((current) =>
                                current && { ...current, grade: newRating }
                              )
                            }
                          >
                            {[0, 1, 2, 3, 4].map((i) => (
                              <RatingItem key={i}>
                                {(state) =>
                                  state === "empty" ? (
                                    <RiStarSLine className="fill-yellow-500 w-6 h-6" />
                                  ) : (
                                    <LiaStarSolid className="fill-yellow-500 w-6 h-6" />
                                  )
                                }
                              </RatingItem>
                            ))}
                          </Rating>
                          {correction.grade} of 5
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          className="border px-3 py-1 rounded-md"
                          onClick={() => setCorrection(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="bg-purple-600 text-white px-3 py-1 rounded-md"
                          onClick={() => handleSaveCorrection(groupDetail)}
                        >
                          Save Grade
                        </button>
                      </div>
                    </div>
                  ) : groupDetail?.assessment ? (
                    <div className="w-full flex justify-between items-end gap-5 border-t pt-3 min-h-[6rem] ">
                      <div className="w-1/2 self-center flex flex-col">
                        <Label className="text-lg font-normal">Reason:</Label>
                        {groupDetail?.assessment?.grade > 3 && (
                          <Label className="text-lg underline">
                            {groupDetail?.assessment?.reason}
                          </Label>
                        )}
                        {groupDetail?.assessment?.grade <= 3 && (
                          <Label className="text-lg font-normal underline">
                            Not Outstanding
                          </Label>
                        )}
                      </div>
                      <div className="w-1/2 flex flex-col justify-end items-end text-primary-binus  cursor-pointer">
                        <Rating
                          value={groupDetail?.assessment?.grade}
                          readOnly
                        >
                          {[0, 1, 2, 3, 4].map((i) => (
                            <RatingItem key={i}>
                              {(state) =>
                                state === "empty" ? (
                                  <RiStarSLine className="fill-purple-500 w-6 h-6" />
                                ) : (
                                  <LiaStarSolid className="fill-purple-500 w-6 h-6" />
                                )
                              }
                            </RatingItem>
                          ))}
                        </Rating>
                        {groupDetail?.assessment?.grade} of 5
                        {/* Only while Graded (2): after the SCC review the grade is final. */}
                        {groupDetail?.projectDetail?.status_id === 2 && (
                          <button
                            type="button"
                            className="mt-1 text-sm underline text-primary-binus"
                            onClick={() => startCorrection(groupDetail)}
                          >
                            Edit Grade
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="w-full flex justify-between items-end gap-5 border-t pt-3 min-h-[6rem]">
                      <div className="w-1/2">
                        {ratingOf(groupDetail) > 3 && (
                          <Label className="text-lg">Reason:</Label>
                        )}
                        {ratingOf(groupDetail) > 3 && (
                          <Textarea
                            onChange={(event) => {
                              const reason = event.target.value;
                              setReasons((typed) => ({
                                ...typed,
                                [groupDetail.id]: reason,
                              }));
                            }}
                            value={reasons[groupDetail.id] ?? ""}
                            maxLength={4000}
                            className="w-auto"
                            placeholder="Reason will be deliver to SCC & HoP"
                          />
                        )}
                      </div>
                      <div className="w-1/2 flex flex-col justify-end items-end text-primary-binus  cursor-pointer">
                        <Rating
                          value={ratingOf(groupDetail)}
                          onValueChange={(newRating) =>
                            setRatings((given) => ({
                              ...given,
                              [groupDetail.id]: newRating,
                            }))
                          }
                        >
                          {[0, 1, 2, 3, 4].map((i) => (
                            <RatingItem key={i}>
                              {(state) =>
                                state === "empty" ? (
                                  <RiStarSLine className="fill-yellow-500 w-6 h-6" />
                                ) : (
                                  <LiaStarSolid className="fill-yellow-500 w-6 h-6" />
                                )
                              }
                            </RatingItem>
                          ))}
                        </Rating>
                        {ratingOf(groupDetail)} of 5
                      </div>
                    </div>
                  )}
                </div>
              )
            )}
            {groupsClassData?.sortedGroups?.map(
              (groupDetail: any, index: number) => (
                <div
                  className="w-full h-fit overflow-y-auto shadow-xl border rounded-xl p-5"
                  key={groupDetail?.group}
                >
                  <div className="w-full flex justify-between items-center">
                    <h1 className="text-xl">Group {groupDetail?.group}</h1>
                    <button className="text-red-500 px-2 py-1 rounded-md flex justify-center items-center gap-1 cursor-default">
                      <FaEyeSlash className="fill-red-500" /> Not Yet Submitted
                    </button>
                  </div>
                  <div className="h-52 flex flex-col justify-start items-start mt-2">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="">NO</TableHead>
                          <TableHead className="">NIM</TableHead>
                          <TableHead className="">NAME</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {groupDetail?.students?.map(
                          (student: any, index: number) => (
                            <TableRow key={student?.student_id}>
                              <TableCell className="font-medium text-center">
                                {index + 1}
                              </TableCell>
                              <TableCell className="">
                                {student?.student_id}
                              </TableCell>
                              <TableCell className=" truncate">
                                {student?.student_name}
                              </TableCell>
                            </TableRow>
                          )
                        )}
                      </TableBody>
                    </Table>
                  </div>
                  <div className="w-full flex justify-between items-end gap-5 border-t pt-3 min-h-[6rem]">
                    <div className="w-full flex flex-col justify-end items-end text-primary-binus  cursor-pointer">
                      <button
                        onClick={() => {
                          if (
                            confirm(
                              "Are you sure you want to delete Group " +
                                groupDetail?.group +
                                "?"
                            )
                          ) {
                            handleDeleteGroup(groupDetail.group);
                          }
                        }}
                        className="text-white bg-red-500 px-3 py-1 rounded-md flex justify-center items-center gap-2 text-nowrap"
                      >
                        <MdDelete className="text-white fill-white w-4 h-4" />
                        Delete Group
                      </button>
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
          {groupsClassData?.sortedGroups?.length < 1 &&
            groupsClassData?.updatedProjects?.length < 1 && (
              <div className="w-full text-center py-5 shadow-xs rounded-md">
                No Group Has Been Created
              </div>
            )}
        </div>
      )}
      {showPreviewDetailProject && (
        <div className="h-fit w-full pt-40 pb-10 flex flex-col gap-5">
          <PreviewDetailComponent
            setShowPreviewDetailProject={setShowPreviewDetailProject}
            expand={expand}
            selectedPreviewProject={selectedPreviewProject}
          />
        </div>
      )}
      {showConfirmationFinalized && (
        <ConfirmationFinalized
          projects={ungradedProjects}
          setShowConfirmationFinalized={setShowConfirmationFinalized}
          ratings={ungradedProjects.map(ratingOf)}
          uploadNotes={ungradedProjects.map(uploadNote)}
          handleFinalize={handleFinalize}
        />
      )}
      {loading && <Loading />}
    </motion.div>
  );
};

export default Page;
