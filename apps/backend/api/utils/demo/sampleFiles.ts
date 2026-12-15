import { csvHeaders, type CsvUploadType } from "../csv/csvParser.js";
import {
  generateStudents,
  generateStaff,
} from "../../prisma/dummy/dummyUsers.js";
import { toCsv } from "../../prisma/dummy/dummyCsv.js";

export function sampleFile(
  type: CsvUploadType,
  format: "csv" = "csv",
  withErrors = false,
) {
  if (format !== "csv") {
    throw new Error(`Unsupported sample format: ${String(format)}`);
  }
  const headers = csvHeaders[type];
  const records: Record<string, string>[] =
    type === "student"
      ? generateStudents(8, { seed: 42, offset: 1000 })
      : generateStaff(8, { seed: 42, offset: 1000 }).filter(
          (row) => row.role !== "HoP",
        );
  records.forEach((row, index) => {
    row.email = `import.${type}.${index + 1}@example.test`;
  });
  if (withErrors) {
    records.push({ ...records[0]! });
    records.push({ ...records[1]!, email: "invalid-email", name: "" });
  }
  const rows = records.map((row) => headers.map((header) => row[header] ?? ""));
  return Buffer.from(toCsv(headers, rows));
}
