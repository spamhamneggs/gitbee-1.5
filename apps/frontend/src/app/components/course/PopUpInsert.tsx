"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CiCircleQuestion } from "react-icons/ci";
import { TiTick } from "react-icons/ti";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  getStudentDataInClass,
  insertProject,
} from "@/app/(pages)/(student)/course/actions";
import { motion } from "framer-motion";
import Link from "next/link";
import Image from "next/image";
import { IoIosArrowRoundBack, IoIosVideocam } from "react-icons/io";
import { SiGithub } from "react-icons/si";
import { BsGlobe2 } from "react-icons/bs";
import { useAuth } from "@/app/context/AuthContext";
import { IoArrowBack } from "react-icons/io5";
import PopUpJoinGroup from "./PopUpJoinGroup";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Check, ChevronsUpDown } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

interface PopUpInsertProps {
  fetchData: any;
  groupMembers: any;
  group: number;
  setShowInsertForm: (value: boolean) => void;
  restoreFocusRef?: React.RefObject<HTMLButtonElement | null>;
  toast: (options: {
    title: string;
    description: string;
    variant?: "default" | "destructive" | null;
  }) => void;
  categories: any;
  majors: { id: number; name: string }[];
  technologies: any;
  userId?: string | undefined;
  course_code: string;
  semester_id: string;
  class_id: string;
  lecturer_id: string;
}

function PopUpInsert(props: PopUpInsertProps) {
  const steps = [
    "Create group",
    "Review group",
    "Project details",
    "Review project",
  ];
  const [currentStep, setCurrentStep] = useState(props.groupMembers?.length > 0 ? 2 : 1);
  const stepTitleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { stepTitleRef.current?.focus(); }, [currentStep]);
  const { session } = useAuth();
  const [loading, setLoading] = useState(false);
  const [dialogMessage, setDialogMessage] = useState<Parameters<PopUpInsertProps["toast"]>[0] | null>(null);
  const changeStep = (step: number) => {
    setDialogMessage(null);
    setCurrentStep(step);
  };
  const announce = (message: Parameters<PopUpInsertProps["toast"]>[0]) => {
    setDialogMessage(message);
    props.toast(message);
  };
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [githubLink, setGithubLink] = useState("");
  const [projectLink, setProjectLink] = useState("");
  const [videoLink, setVideoLink] = useState("");
  const [thumbnail, setThumbnail] = useState<File | undefined>(undefined);
  const thumbnailUrl = useMemo(
    () => (thumbnail ? URL.createObjectURL(thumbnail) : undefined),
    [thumbnail]
  );
  useEffect(() => {
    if (!thumbnailUrl) return;
    return () => URL.revokeObjectURL(thumbnailUrl);
  }, [thumbnailUrl]);
  const [documentation, setDocumentation] = useState<File | undefined>(
    undefined
  );
  const [pdfUrl, setPdfUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!pdfUrl) return;
    return () => URL.revokeObjectURL(pdfUrl);
  }, [pdfUrl]);
  const [gallery, setGallery] = useState<File[]>([]);
  const galleryUrls = useMemo(
    () => gallery.map((file) => URL.createObjectURL(file)),
    [gallery]
  );
  useEffect(() => {
    return () => galleryUrls.forEach((url) => URL.revokeObjectURL(url));
  }, [galleryUrls]);
  const [categoryId, setCategoryId] = useState("");
  const [selectedTechnologies, setSelectedTechnologies] = useState<string[]>(
    []
  );
  const [dropdownsTechno, setDropdownsTechno] = useState<number[]>([0]);
  const [openStatesTechno, setOpenStatesTechno] = useState<boolean[]>([false]);
  const [majorId, setMajorId] = useState(0);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLDivElement>(null);
  const [listStudent, setListStudent] = useState<any[]>([]);

  const [prevGroupMembers, setPrevGroupMembers] = useState(props.groupMembers);
  if (props.groupMembers !== prevGroupMembers) {
    setPrevGroupMembers(props.groupMembers);
    if (props.groupMembers?.length > 0) {
      setCurrentStep(2);
    }
  }


  useEffect(() => {
    const fetchStudentList = async () => {
      const resultStudentList = await getStudentDataInClass(
        props.semester_id,
        props.course_code,
        props.class_id
      );
      setListStudent(resultStudentList?.data ?? []);
    };
    fetchStudentList();
  }, [props.semester_id, props.course_code, props.class_id]);


  const isValidUrl = (urlString: string) => {
    var urlPattern = new RegExp(
      "^(https?:\\/\\/)?" +
        "((([a-z\\d]([a-z\\d-]*[a-z\\d])*)\\.)+[a-z]{2,}|" +
        "((\\d{1,3}\\.){3}\\d{1,3}))" +
        "(\\:\\d+)?(\\/[-a-z\\d%_.~+]*)*" +
        "(\\?[;&a-z\\d%_.~+=-]*)?" +
        "(\\#[-a-z\\d_]*)?$",
      "i"
    );
    return !!urlPattern.test(urlString);
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: 1 } },
  };

  const MAX_FILE_SIZE = 500 * 1024;
  const isFileUnderMaxSize = (file: File | undefined): boolean => {
    return !!file && file.size <= MAX_FILE_SIZE;
  };

  const validateForm = () => {
    const errors: Record<string, string> = {};
    if (!title) errors.title = "Project name is required";
    else if (title.length < 5)
      errors.title = "Project name length must be at least 5 characters";

    if (!description) errors.description = "Project description is required";
    else if (description.length < 100)
      errors.description =
        "Project description length must be at least 100 characters";

    if (!githubLink) errors.githubLink = "GitHub link is required";
    else if (!isValidUrl(githubLink))
      errors.githubLink = "GitHub link is format is incorrect";

    if (!projectLink) errors.projectLink = "Project link is required";
    else if (!isValidUrl(projectLink))
      errors.projectLink = "Project link is format is incorrect";

    if (!thumbnail) errors.thumbnail = "Project cover is required";

    else if (!isFileUnderMaxSize(thumbnail))
      errors.thumbnail = "Thumbnail exceeds the maximum size of 500KB.";

    if (gallery.length === 0)
      errors.gallery = "At least one gallery image is required";

    const invalidGalleryFiles = gallery.filter(
      (file) => !isFileUnderMaxSize(file)
    );
    if (invalidGalleryFiles.length > 0) {
      errors.gallery =
        "One or more gallery files exceed the maximum size of 500KB.";
    }

    if (!props.majors.some((major) => major.id === majorId)) errors.majorId = "Choose your major.";

    if (!categoryId) errors.categoryId = "Choose a category for your project.";

    if (!documentation)
      errors.documentation = "Project documentation is required";
    else if (!isFileUnderMaxSize(documentation))
      errors.documentation = "Documentation exceeds the maximum size of 500KB.";

    setFormErrors(errors);
    const firstInvalid = Object.keys(errors)[0];
    if (firstInvalid && formRef.current) {
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus());
    }
    return !firstInvalid;
  };

  const addDropdown = () => {
    const newIndex = dropdownsTechno.length;
    setDropdownsTechno([...dropdownsTechno, newIndex]);
    setSelectedTechnologies([...selectedTechnologies, ""]);
    setOpenStatesTechno([...openStatesTechno, false]);
  };

  const handleSelect = (index: number, id: string) => {
    const updatedTechnologies = [...selectedTechnologies];
    updatedTechnologies[index] = id;
    setSelectedTechnologies(updatedTechnologies);
  };

  const togglePopover = (index: number, isOpen: boolean) => {
    const updatedOpenStatesTechno = [...openStatesTechno];
    updatedOpenStatesTechno[index] = isOpen;
    setOpenStatesTechno(updatedOpenStatesTechno);
  };

  const handleSubmit = async () => {
    if (validateForm()) changeStep(4);
    const fileToBase64 = (file: File): Promise<string> => {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = (error) => reject(error);
      });
    };
    const documentationBase64 = documentation
      ? await fileToBase64(documentation)
      : "";

    setPdfUrl(documentationBase64);
  };

  const handleFinalized = async () => {
    setDialogMessage(null);
    setLoading(true);
    const studentLeaderId = session?.nim ? session?.nim : "";
    const groupMembersId = props.groupMembers.map(
      (member: any) => member.student_id
    );
    try {
      const result = await insertProject({
        lecturerId: props.lecturer_id ? props.lecturer_id : "",
        studentLeaderId,
        title,
        description,
        semesterId: props.semester_id,
        courseId: props.course_code,
        className: props.class_id,
        githubLink,
        projectLink,
        videoLink,
        thumbnail,
        documentation,
        gallery,
        categoryId,
        selectedTechnologies,
        majorId,
        groupMembersId,
        group: props.groupMembers[0]?.group
          ? props.groupMembers[0]?.group
          : props.group,
      });
      if (!result?.success) {
        announce({
          title: "Project could not be submitted",
          description: result?.message ?? "Check your connection and try again. Your files are still here.",
          variant: "destructive",
        });
        return;
      }
      props.toast({ title: "Project submitted", description: `${title} has been submitted.` });
      await props.fetchData();
      props.setShowInsertForm(false);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !loading) props.setShowInsertForm(false); }}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl flex-col gap-0 overflow-hidden rounded-xl p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          stepTitleRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (props.restoreFocusRef?.current) {
            event.preventDefault();
            props.restoreFocusRef.current.focus();
          }
        }}
      >
        <div className="border-b border-slate-200 px-5 pb-5 pt-6 sm:px-6">
          <DialogTitle ref={stepTitleRef} tabIndex={-1} className="pr-8 font-montserrat text-xl font-semibold text-slate-900 outline-none">Upload project</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-slate-500">
            {props.course_code}, class {props.class_id}
          </DialogDescription>
          <ol aria-label="Upload steps" className="mt-6 grid grid-cols-4 gap-2 sm:gap-4">
            {steps.map((step, index) => (
              <li key={step} aria-current={currentStep === index + 1 ? "step" : undefined}>
                <button
                  type="button"
                  disabled={loading || index === 0 || currentStep < index + 1}
                  aria-label={`Step ${index + 1}: ${step}`}
                  onClick={() => changeStep(index + 1)}
                  className={`flex w-full flex-col items-start gap-2 rounded-md border-t-2 pt-3 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus sm:text-sm ${currentStep === index + 1 ? "border-primary-binus font-medium text-primary-binus" : "border-slate-200 text-slate-500"}`}
                >
                  <span className={currentStep === index + 1 ? "text-primary-binus" : "text-slate-500"}>{index + 1}</span>
                  <span className={currentStep === index + 1 ? "text-primary-binus" : "text-slate-500"}>{step}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        {dialogMessage && (
          <p role={dialogMessage.variant === "destructive" ? "alert" : "status"} className="border-b border-slate-200 px-6 py-3 text-sm text-slate-700">
            <strong>{dialogMessage.title}</strong> {dialogMessage.description}
          </p>
        )}
        <div aria-busy={loading} className="min-h-0 overflow-y-auto overscroll-contain">
          <div inert={loading} className={loading ? "opacity-50" : undefined}>
      {currentStep === 1 && (
        <PopUpJoinGroup
          listStudent={listStudent ? listStudent : []}
          setLoading={setLoading}
          fetchData={props.fetchData}
          toast={announce}
          userId={session?.nim}
          setCurrentStep={setCurrentStep}
          course_code={props.course_code}
          semester_id={props.semester_id}
          class_id={props.class_id}
        />
      )}
      {currentStep === 2 && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex min-w-0 flex-col gap-5 px-5 py-6 sm:px-6"
        >
          <h3 className="text-lg font-semibold text-slate-900">Review your group</h3>
          <ul className="divide-y divide-slate-100">
            {props.groupMembers.map((member: any) => (
              <li key={member.student_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="min-w-0 break-words text-sm font-medium text-slate-700">{member.student_name}</span>
                <span className="text-sm text-slate-500">NIM {member.student_id}</span>
              </li>
            ))}
          </ul>
          <Button type="button" className="w-full bg-primary-binus text-white hover:bg-primary-binus/90" onClick={() => changeStep(3)}>
            Continue to project details
          </Button>
        </div>
      )}
      {currentStep === 3 && (
        <div
          ref={formRef}
          onClick={(e) => e.stopPropagation()}
          className="flex min-w-0 flex-col gap-5 px-5 py-6 sm:px-6"
        >
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="project_name">
                Project Name <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>The title of your project.</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <Input
              type="text"
              id="project_name"
                name="title"
                aria-invalid={Boolean(formErrors.title)}
                aria-describedby={formErrors.title ? "project_name-error" : undefined}
              placeholder="Project Name"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            {formErrors.title && (
              <span id="project_name-error" role="alert" className="text-red-500 text-sm px-0.5">
                {formErrors.title}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="project_description">
                Project Description{" "}
                <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      Short summary of the project's about, purpose, goals, and
                      features.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <Textarea
              id="project_description"
                name="description"
                aria-invalid={Boolean(formErrors.description)}
                aria-describedby={formErrors.description ? "project_description-error" : undefined}
              placeholder="Describe Your Project . . ."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            {formErrors.description && (
              <span id="project_description-error" role="alert" className="text-red-500 text-sm px-0.5">
                {formErrors.description}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="github_link">
                GitHub Link <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      URL that directs users to your project's repository on
                      GitHub
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <Input
              type="text"
              id="github_link"
                name="githubLink"
                aria-invalid={Boolean(formErrors.githubLink)}
                aria-describedby={formErrors.githubLink ? "github_link-error" : undefined}
              placeholder="GitHub Link"
              value={githubLink}
              onChange={(e) => setGithubLink(e.target.value)}
            />
            {formErrors.githubLink && (
              <span id="github_link-error" role="alert" className="text-red-500 text-sm px-0.5">
                {formErrors.githubLink}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="project_link">
                Project Link <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      URL that directs users to your live project's or
                      <br />
                      downloadable project files
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <Input
              type="text"
              id="project_link"
                name="projectLink"
                aria-invalid={Boolean(formErrors.projectLink)}
                aria-describedby={formErrors.projectLink ? "project_link-error" : undefined}
              placeholder="Project Link"
              value={projectLink}
              onChange={(e) => setProjectLink(e.target.value)}
            />
            {formErrors.projectLink && (
              <span id="project_link-error" role="alert" className="text-red-500 text-sm px-0.5">
                {formErrors.projectLink}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="video_link">Video link</Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>URL that directs users to your video project</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <Input
              type="text"
              id="video_link"
              placeholder="Video Link (Optional)"
              value={videoLink}
              onChange={(e) => setVideoLink(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="cover">
                Cover <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      Image or visual representation that showcases the
                      project's
                      <br />
                      main theme or cover.
                      <br />
                      <span className="text-primary-orange">
                        Recommended (1 : 1) Portrait
                      </span>
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <div>
              <Input
                id="cover"
                name="thumbnail"
                aria-invalid={Boolean(formErrors.thumbnail)}
                aria-describedby={formErrors.thumbnail ? "cover-error" : undefined}
                type="file"
                accept="image/jpeg, image/png"
                onChange={(event) => {
                  setThumbnail(event.target.files?.[0]);
                }}
              />
              <div className="flex flex-col gap-1">
                <span className="text-[0.7rem] text-primary-orange">
                  * 1 File Only (.jpg .jpeg .png). Max Size 500 Kb
                </span>
                {formErrors.thumbnail && (
                  <span id="cover-error" role="alert" className="text-red-500 text-sm px-0.5">
                    {formErrors.thumbnail}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="gallery">
                Gallery <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      Collection of images, screenshots, or media related to the
                      <br />
                      project, providing visual insights into its features,
                      <br />
                      design, and functionality.
                      <br />
                      <span className="text-primary-orange">
                        Recommended (1 : 1) Portrait
                      </span>
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <div>
              <Input
                id="gallery"
                name="gallery"
                aria-invalid={Boolean(formErrors.gallery)}
                aria-describedby={formErrors.gallery ? "gallery-error" : undefined}
                type="file"
                multiple
                accept="image/jpeg, image/png"
                onChange={(event) => {
                  const selectedFiles = event.target.files
                    ? Array.from(event.target.files)
                    : [];

                  if (selectedFiles.length <= 4) {
                    setGallery(selectedFiles);
                    return;
                  }

                  if (selectedFiles.length > 4) {
                    event.target.value = "";
                    alert("You can only upload a maximum of 4 files.");
                    return;
                  }
                }}
              />
              <div className="flex flex-col">
                <span className="text-[0.7rem] text-primary-orange">
                  * Max 4 File Only (.jpg .jpeg .png). Max Size 500 Kb
                </span>
                {formErrors.gallery && (
                  <span id="gallery-error" role="alert" className="text-red-500 text-sm px-0.5">
                    {formErrors.gallery}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="documentation">
                Documentation <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      comprehensive collection of written materials that explain
                      <br />
                      the project's structure, functionality, and usage.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <div>
              <Input
                id="documentation"
                name="documentation"
                aria-invalid={Boolean(formErrors.documentation)}
                aria-describedby={formErrors.documentation ? "documentation-error" : undefined}
                type="file"
                accept="application/pdf"
                onChange={(event) => {
                  setDocumentation(event.target.files?.[0]);
                  if (event.target.files?.[0]) {
                    const url = URL.createObjectURL(event.target.files?.[0]);
                    setPdfUrl(url);
                  }
                }}
              />
              <div className="flex flex-col">
                <span className="text-[0.7rem] text-primary-orange">
                  * 1 File Only (.pdf)
                </span>
                {formErrors.documentation && (
                  <span id="documentation-error" role="alert" className="text-red-500 text-sm px-0.5">
                    {formErrors.documentation}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-start items-center gap-1">
              <Label className="text-slate-700" htmlFor="category">
                Category <span className="text-primary-orange">*</span>
              </Label>
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                    <CiCircleQuestion className="w-4 h-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>Category for your projects</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
            <div className="border rounded-md">
              <select
                id="category"
                name="categoryId"
                aria-invalid={Boolean(formErrors.categoryId)}
                aria-describedby={formErrors.categoryId ? "category-error" : undefined}
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background border-r-8 border-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <option value="" disabled>
                  Choose a category
                </option>
                {props.categories?.map((category: any) => (
                  <option key={category?.id} value={category.id}>
                    {category?.name}
                  </option>
                ))}
              </select>
              {formErrors.categoryId && <p id="category-error" role="alert" className="mt-2 text-sm text-red-600">{formErrors.categoryId}</p>}
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <Label htmlFor="major" className="text-slate-700">Major <span className="text-primary-orange">*</span></Label>
            <select id="major" name="majorId" value={majorId || ""} onChange={(event) => setMajorId(Number(event.target.value))}
              aria-invalid={Boolean(formErrors.majorId)} aria-describedby={formErrors.majorId ? "major-error" : undefined}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <option value="" disabled>Choose your major</option>
              {props.majors.map((major) => <option key={major.id} value={major.id}>{major.name}</option>)}
            </select>
            {formErrors.majorId && <p id="major-error" role="alert" className="text-sm text-red-600">{formErrors.majorId}</p>}
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex justify-between items-start">
              <div className="flex justify-start items-center gap-1">
                <Label className="text-slate-700" htmlFor="technology-0">
                  Technology (optional)
                </Label>
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger type="button" aria-label="More information" className="inline-flex h-8 w-8 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                      <CiCircleQuestion className="w-4 h-4" />
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>Technology you use for your projects</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
              <div className="pt-1">
                <button type="button" className="rounded px-2 py-1 text-sm text-primary-binus hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus" onClick={addDropdown}>
                  Add technology
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-3">
              {dropdownsTechno.map((techno) => (
                <Popover
                  key={techno}
                  open={openStatesTechno[techno] ?? false}
                  onOpenChange={(isOpen) => togglePopover(techno, isOpen)}
                >
                  <PopoverTrigger asChild>
                    <Button
                      id={`technology-${techno}`}
                      variant="outline"
                      role="combobox"
                      aria-expanded={openStatesTechno[techno]}
                      className="w-full min-w-0 justify-between whitespace-normal text-left"
                    >
                      {selectedTechnologies[techno]
                        ? props.technologies.find(
                            (tech: any) =>
                              tech.id === selectedTechnologies[techno]
                          )?.name || "Select technology"
                        : "Select technology"}
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] p-0">
                    <Command>
                      <CommandInput placeholder="Search technology..." />
                      <CommandList>
                        <CommandEmpty>No technologies found.</CommandEmpty>
                        <CommandGroup>
                          <CommandItem key="" value="" disabled>
                            Choose a technology
                          </CommandItem>
                          {props.technologies.map((tech: any) => (
                            <CommandItem
                              key={tech.id}
                              value={tech.id}
                              onSelect={() => {
                                handleSelect(techno, tech.id);
                                togglePopover(techno, false);
                              }}
                              disabled={selectedTechnologies.includes(tech.id)}
                            >
                              <Check
                                className={cn(
                                  "mr-2 h-4 w-4",
                                  selectedTechnologies[techno] === tech.id
                                    ? "opacity-100"
                                    : "opacity-0"
                                )}
                              />
                              {tech.name}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              ))}
            </div>
          </div>
          <button
            onClick={handleSubmit}
            type="submit"
            className="min-h-10 rounded-lg bg-primary-binus px-4 py-2.5 text-sm font-medium text-white hover:bg-primary-binus/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2"
          >
            Review project
          </button>
        </div>
      )}
      {currentStep === 4 && (
        <motion.div
          onClick={(e) => e.stopPropagation()}
          className="flex min-w-0 flex-col gap-5 px-5 py-6 sm:px-6"
          initial="hidden"
          animate="visible"
          exit="hidden"
        >
          <motion.div
            className="w-full min-w-0"
            variants={containerVariants}
          >
            <div className="flex w-full min-w-0 flex-col">
              <div className="flex w-full flex-col items-start gap-5 border-b border-slate-100 pb-5 sm:flex-row">
                <div className="flex w-full min-w-0 flex-col gap-1 sm:w-2/3">
                  <h2 className="break-words text-2xl font-semibold text-slate-900">
                    {title}{" "}
                    <span className="text-sm font-normal">
                      (
                      {
                        props.categories?.find(
                          (category: any) => category?.id == categoryId
                        )?.name
                      }
                      )
                    </span>
                  </h2>
                  <p className="text-sm text-slate-500">
                    By:{" "}
                    {props.groupMembers.map((row: any, index: number) => {
                      return (
                        <span
                          key={row?.student_id}
                          className="capitalize text-gray-500"
                        >
                          {row?.student_name.toLowerCase()}
                          {index + 1 < props.groupMembers.length ? ", " : ""}
                        </span>
                      );
                    })}
                  </p>
                  <p className="text-sm text-slate-600">Major: {props.majors.find((major) => major.id === majorId)?.name}</p>
                  <div className="my-3 max-w-prose">
                    <p className="break-words text-sm leading-7 text-slate-600">
                      {description}
                    </p>
                  </div>
                  <div className="h-fit flex-grow mb-3">
                    <p className="text-sm text-slate-600">
                      {selectedTechnologies?.map((techId, index) => {
                        const tech = props.technologies.find(
                          (t: any) => t.id === techId
                        );
                        return (
                          <span key={techId}>
                            {tech?.name || "Unknown"}
                            {index + 1 < selectedTechnologies.length
                              ? ", "
                              : ""}
                          </span>
                        );
                      })}
                    </p>
                  </div>
                  <Link
                    href={githubLink}
                    className="my-1 flex min-w-0 items-start gap-2 break-all text-sm text-primary-binus"
                  >
                    <SiGithub fill="#EB9327" />
                    {githubLink}
                  </Link>
                  <Link
                    href={projectLink}
                    className="my-1 flex min-w-0 items-start gap-2 break-all text-sm text-primary-binus"
                  >
                    <BsGlobe2 fill="#EB9327" /> {projectLink}
                  </Link>
                  {videoLink && videoLink != "" && (
                    <Link
                      href={videoLink}
                      className="my-1 flex min-w-0 items-start gap-2 break-all text-sm text-primary-binus"
                    >
                      <IoIosVideocam fill="#EB9327" />{" "}
                      {videoLink}
                    </Link>
                  )}
                </div>
                <div className="w-full sm:w-1/3">
                  {thumbnailUrl ? (
                    <Image
                      src={thumbnailUrl}
                      width={960}
                      height={384}
                      alt="Thumbnail preview"
                      className="aspect-square w-full rounded-lg border border-slate-200 object-contain"
                    />
                  ) : null}
                </div>
              </div>
              <div className="my-4 grid w-full gap-3 sm:grid-cols-2">
                {galleryUrls.map((url, index) => (
                  <Image
                    key={url}
                    src={url}
                    width={576}
                    height={384}
                    alt={`Gallery Image ${index + 1}`}
                    className="aspect-video w-full rounded-lg border border-slate-200 object-contain"
                  />
                ))}
              </div>
              <p className="mt-4 break-words text-sm text-slate-600">{documentation?.name}</p>
              {pdfUrl ? <iframe title="Documentation preview" src={pdfUrl} className="h-96 w-full" /> : null}
            </div>
          </motion.div>
          <button
            onClick={handleFinalized}
            type="submit"
            className="min-h-10 w-full rounded-lg bg-primary-binus px-4 py-2.5 text-sm font-medium text-white hover:bg-primary-binus/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2"
          >
            Submit project
          </button>
        </motion.div>
      )}
          </div>
      {loading && (
        <div className="flex min-w-0 flex-col gap-5 px-5 py-6 sm:px-6 justify-center items-center">
          <p role="status" className="py-10 text-center text-sm text-slate-600">Saving your changes...</p>
        </div>
      )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default PopUpInsert;
