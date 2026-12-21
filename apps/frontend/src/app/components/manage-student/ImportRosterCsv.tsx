import { uploadStudentRosterCsv } from "@/app/(pages)/(admin)/manage-student/actions";
import CsvImporter, {
  type CsvImportResult,
  type CsvReport,
  type CsvTypeOption,
} from "@/app/components/csv-import/CsvImporter";

interface ImportRosterCsvProps {
  setOpen: (value: boolean) => void;
  onImported?: (report: CsvReport) => void;
  restoreFocusRef?: { current: HTMLElement | null } | undefined;
}

const rosterOptions: Record<string, CsvTypeOption> = {
  roster: {
    label: "Lab Roster",
    template: "/csv/student-roster-template.csv",
    columns:
      'student_id, student_name, term_code, course_code, class (must start with "L")',
  },
};

// The roster upload writes class enrolments (studentListTransaction), not user
// accounts. It posts to POST /user/admin/upload-student-roster-csv so admins
// can load lab enrolments through the validated CSV pipeline.
function ImportRosterCsv({
  setOpen,
  onImported,
  restoreFocusRef,
}: ImportRosterCsvProps) {
  const uploadFn = async (file: File): Promise<CsvImportResult> => {
    const result = await uploadStudentRosterCsv(file);
    return result as
      | { success: true; data: CsvReport }
      | { success: false; message: string };
  };

  return (
    <CsvImporter
      title="Import student lab roster (CSV)"
      description="Upload a CSV file of student lab class enrolments. Each row supplies its own term code and non-lab classes are reported as errors."
      options={rosterOptions}
      defaultOption="roster"
      uploadFn={uploadFn}
      onClose={() => setOpen(false)}
      onImported={(_type, report) => onImported?.(report)}
      restoreFocusRef={restoreFocusRef}
    />
  );
}

export default ImportRosterCsv;
