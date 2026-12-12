"use client";
import type { ReactElement } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type DDMenuSemesterProps = {
  filter: string;
  options: any;
  icon: ReactElement;
  className?: string;
  currentSemester: any;
  setCurrentSemester: any;
};

const DDMenuSemester = ({ filter, options, icon, className, currentSemester, setCurrentSemester }: DDMenuSemesterProps) => {
  const semesters = Array.isArray(options?.data) ? options.data : [];
  const current = currentSemester?.data;
  const id = current?.SemesterId ?? current?.SemesterID;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={semesters.length === 0} aria-label="Select semester" className={`min-h-11 max-w-full justify-between gap-3 ${className ?? ""}`}>
          <span aria-hidden="true" className="shrink-0 border-r pr-3">{icon}</span>
          <span className="truncate text-sm font-normal text-slate-600">{current?.Description || filter}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup value={id ? String(id) : ""} onValueChange={(value) => {
          const selected = semesters.find((semester: any) => String(semester.SemesterID ?? semester.SemesterId) === value);
          if (selected) setCurrentSemester({ data: {
            SemesterId: selected.SemesterID ?? selected.SemesterId, Description: selected.Description,
          } });
        }}>
          {semesters.map((semester: any) => (
            <DropdownMenuRadioItem key={semester.SemesterID ?? semester.SemesterId} value={String(semester.SemesterID ?? semester.SemesterId)}>
              {semester.Description}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
export default DDMenuSemester;
