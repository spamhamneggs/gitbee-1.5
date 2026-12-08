"use client";
import React, { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { createGroup } from "@/app/(pages)/(student)/course/actions";

interface PopUpJoinGroupProps {
  listStudent: any[];
  fetchData: any;
  toast: (options: {
    title: string;
    description: string;
    variant?: "default" | "destructive" | null;
  }) => void;
  userId?: string | undefined;
  setCurrentStep: (value: number) => void;
  setLoading: (value: boolean) => void;
  course_code: string;
  semester_id: string;
  class_id: string;
} 

// The roster can spell a NIM with a different case or stray spaces (the Excel
// import keeps them, and the backend matches IDs the same way), so a selected
// ID and a roster ID are never compared with ===.
const studentIdKey = (studentId: string | undefined) =>
  studentId?.trim().toLowerCase() ?? "";
const sameStudentId = (a: string | undefined, b: string | undefined) =>
  studentIdKey(a) !== "" && studentIdKey(a) === studentIdKey(b);

function PopUpJoinGroup(props: PopUpJoinGroupProps) {
  const [totalMember, setTotalMember] = useState(2);
  const [openStates, setOpenStates] = useState<boolean[]>([false]);
  const [selectedStudents, setSelectedStudents] = useState<string[]>([
    props.userId || "",
  ]);
  const [isAgreementChecked, setIsAgreementChecked] = useState(false);

  // The roster line for a member slot, or just the ID while the roster is
  // still loading.
  const slotLabel = (studentId: string | undefined) => {
    if (!studentId) return "Select student...";
    const student = props.listStudent?.find((entry) =>
      sameStudentId(entry.student_id, studentId)
    );
    return student
      ? `${String(student.student_id).trim()} - ${student.student_name}`
      : studentId;
  };

  const handleSelect = (index: number, value: string) => {
    const newSelection = [...selectedStudents];
    newSelection[index] = value;
    setSelectedStudents(newSelection);
  };

  const togglePopover = (index: number, isOpen: boolean) => {
    const updatedOpenStates = [...openStates];
    updatedOpenStates[index] = isOpen;
    setOpenStates(updatedOpenStates);
  };

  const addMember = () => {
    setTotalMember(totalMember + 1);
    setOpenStates([...openStates, false]);
    setSelectedStudents([...selectedStudents, ""]);
  };

  const handleCheckboxChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setIsAgreementChecked(event.target.checked);
  };

  const handleCreate = async () => {
    if (!isAgreementChecked) {
      props.toast({
        title: "Agreement Required",
        variant: "destructive",
        description: "You must agree to the terms before creating the group.",
      });
      return;
    }

    props.setLoading(true);
    try {
      const result = await createGroup({
        semester_id: props.semester_id,
        course_id: props.course_code,
        student_ids: selectedStudents,
        class_id: props.class_id,
      });
      if (!result?.success) {
        props.toast({
          title: "Group could not be created",
          description: result?.message ?? "Check your connection and try again.",
          variant: "destructive",
        });
        return;
      }
      props.toast({ title: "Group created", description: "Review your group before adding your project." });
      await props.fetchData();
      props.setCurrentStep(2);
    } finally {
      props.setLoading(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-6 px-5 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">Create your group</h3>
          <p className="mt-1 text-sm text-slate-500">Class {props.class_id.toUpperCase()}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={addMember} className="text-primary-binus">
          Add member
        </Button>
      </div>
      <div className="flex flex-col gap-4">
        {Array.from({ length: totalMember }).map((_, index) => (
          <Popover
            // eslint-disable-next-line @eslint-react/no-array-index-key -- member slots keep their position when new slots are appended
            key={index}
            open={openStates[index] ?? false}
            onOpenChange={(isOpen) => togglePopover(index, isOpen)}
          >
            <div className="min-w-0 space-y-2">
              <label htmlFor={`group-member-${index}`} className="block text-sm font-medium text-slate-700">
                {index === 0 ? "You, the group leader" : `Member ${index + 1}`}
              </label>
              <PopoverTrigger asChild>
                <Button
                  id={`group-member-${index}`}
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={openStates[index] ?? false}
                  className="h-auto min-h-11 w-full min-w-0 justify-between whitespace-normal text-left text-slate-700"
                  disabled={index === 0}
                >
                  <span className="min-w-0 break-words text-slate-700">{slotLabel(selectedStudents[index])}</span>
                  <ChevronsUpDown aria-hidden="true" className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] p-0">
                <Command>
                  <CommandInput placeholder="Search student..." />
                  <CommandList>
                    <CommandEmpty>No student found.</CommandEmpty>
                    <CommandGroup>
                      {props.listStudent.map((student) => (
                        <CommandItem
                          key={student.student_id}
                          value={student.student_id}
                          onSelect={(currentValue: string) => {
                            handleSelect(index, sameStudentId(currentValue, selectedStudents[index]) ? "" : currentValue);
                            togglePopover(index, false);
                          }}
                          disabled={selectedStudents.some((selected) => sameStudentId(selected, student.student_id)) || student.is_disable === 1}
                        >
                          <Check aria-hidden="true" className={cn("mr-2 h-4 w-4 shrink-0", sameStudentId(selectedStudents[index], student.student_id) ? "opacity-100" : "opacity-0")} />
                          <span className="min-w-0 break-words text-slate-700">{student.student_id} - {student.student_name}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </div>
          </Popover>
        ))}
      </div>
      <div className="flex items-start gap-3 rounded-lg bg-slate-50 p-4">
        <input type="checkbox" name="agreement" id="agreement" checked={isAgreementChecked} onChange={handleCheckboxChange} className="mt-1 h-4 w-4 shrink-0 accent-primary-binus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus" />
        <label htmlFor="agreement" className="text-sm leading-6 text-slate-600">
          I acknowledge that I am responsible for moderating the group and ensuring discussions remain respectful and lawful.
        </label>
      </div>
      <Button type="button" className="w-full bg-primary-binus text-white hover:bg-primary-binus/90" onClick={handleCreate}>
        Create group
      </Button>
    </div>
  );
}

export default PopUpJoinGroup;
