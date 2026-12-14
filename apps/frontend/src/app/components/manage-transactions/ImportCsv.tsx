import { uploadTransactionsCsv } from "@/app/(pages)/(admin)/manage-transactions/actions";
import CsvImporter, {
  type CsvImportResult,
  type CsvReport,
  type CsvTypeOption,
} from "@/app/components/csv-import/CsvImporter";

interface ImportCsvProps {
  setOpenImportCsv: (value: boolean) => void;
  fetchData: (report?: CsvReport) => void;
  restoreFocusRef?: { current: HTMLElement | null } | undefined;
}

const transactionOptions: Record<string, CsvTypeOption> = {
  transactions: {
    label: "Class Transactions",
    template: "/csv/transactions-template.csv",
    columns:
      "term_code, lecturer_code, lecturer_name, course_code, course_name, class, location",
  },
};

function ImportCsv(props: ImportCsvProps) {
  const uploadFn = async (file: File): Promise<CsvImportResult> => {
    const result = await uploadTransactionsCsv(file);
    return result as
      | { success: true; data: CsvReport }
      | { success: false; message: string };
  };

  return (
    <CsvImporter
      title="Import class transactions from CSV"
      description="Upload a CSV file of class transactions. Each row supplies its own BINUS term code."
      options={transactionOptions}
      defaultOption="transactions"
      uploadFn={uploadFn}
      onClose={() => props.setOpenImportCsv(false)}
      onImported={(_type, report) => props.fetchData(report)}
      restoreFocusRef={props.restoreFocusRef}
    />
  );
}

export default ImportCsv;
