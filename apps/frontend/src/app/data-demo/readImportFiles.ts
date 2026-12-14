export const importHeaders = {
  student: ["nim", "name", "email", "binusian_id", "major_code", "password"],
  staff: [
    "lecturer_code",
    "name",
    "email",
    "binusian_id",
    "role",
    "major_codes",
    "password",
  ],
};

export type ImportFile = {
  name: string;
  type: "student" | "staff";
  rows: { line: number; data: Record<string, string> }[];
};

const ALL_EXPECTED_HEADERS = [importHeaders.student, importHeaders.staff];

function parseCsvRecords(
  text: string,
  delimiter: "," | ";",
  name: string,
): { line: number; cells: string[] }[] {
  const records: { line: number; cells: string[] }[] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStart = true;
  let quoteClosed = false;
  let currentLine = 1;
  let rowStartLine = 1;

  const pushRow = () => {
    row.push(field.trim());
    field = "";
    fieldStart = true;
    quoteClosed = false;
    if (row.some((cell) => cell !== "")) {
      if (row.length > 31) {
        throw new Error(name + ": use at most 31 columns.");
      }
      records.push({ line: rowStartLine, cells: row });
    }
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        if (ch === "\r") {
          currentLine += 1;
          if (text[index + 1] === "\n") {
            index += 1;
            field += "\r\n";
          } else {
            field += "\r";
          }
        } else if (ch === "\n") {
          currentLine += 1;
          field += "\n";
        } else {
          field += ch;
        }
      }
      continue;
    }

    if (quoteClosed) {
      if (ch === " " || ch === "\t") continue;
      if (ch === delimiter) {
        row.push(field.trim());
        field = "";
        fieldStart = true;
        quoteClosed = false;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[index + 1] === "\n") index += 1;
        pushRow();
        currentLine += 1;
        rowStartLine = currentLine;
        continue;
      }
      throw new Error(name + ": malformed quoted field on line " + currentLine + ".");
    }

    if (fieldStart && (ch === " " || ch === "\t")) {
      continue;
    }

    if (fieldStart && ch === '"') {
      if (row.length === 0 && field === "") rowStartLine = currentLine;
      inQuotes = true;
      fieldStart = false;
      continue;
    }

    if (ch === delimiter) {
      if (row.length === 0 && field === "") rowStartLine = currentLine;
      row.push(field.trim());
      field = "";
      fieldStart = true;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[index + 1] === "\n") index += 1;
      pushRow();
      currentLine += 1;
      rowStartLine = currentLine;
      continue;
    }

    if (ch === '"') {
      throw new Error(name + ": unexpected quote on line " + currentLine + ".");
    }

    if (row.length === 0 && field === "") rowStartLine = currentLine;
    field += ch;
    fieldStart = false;
  }

  if (inQuotes) {
    throw new Error(name + ": unclosed quoted field.");
  }

  if (row.length > 0 || field.trim() !== "") {
    pushRow();
  }

  return records;
}

function detectDelimiter(text: string): "," | ";" {
  const firstLine = text.split(/\r\n|\r|\n/, 1)[0] ?? "";
  const semiHeaders = firstLine
    .split(";")
    .map((header) => header.replaceAll("\uFEFF", "").replace(/^"|"$/g, "").trim());
  if (
    ALL_EXPECTED_HEADERS.some((expected) =>
      expected.every((key) => semiHeaders.includes(key)),
    )
  ) {
    return ";";
  }
  return ",";
}

export function parseImportFile(name: string, bytes: ArrayBuffer): ImportFile {
  if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024)
    throw new Error(name + ": choose a nonempty file up to 5 MB.");
  const extension = name.split(".").pop()?.toLowerCase();
  if (extension !== "csv")
    throw new Error(name + ": choose a CSV (.csv) file.");

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(
      name + ": save CSV files using UTF-8 encoding (CSV UTF-8 in Excel).",
    );
  }
  if (text.startsWith("\uFEFF")) {
    text = text.slice(1);
  }

  const delimiter = detectDelimiter(text);
  const records = parseCsvRecords(text, delimiter, name);
  const headerRecord = records[0];
  if (!headerRecord) throw new Error(name + ": no rows found.");

  const headers = headerRecord.cells.map((value) =>
    value.replaceAll("\uFEFF", "").trim(),
  );
  const type = headers.includes("nim") ? "student" : "staff";
  const expected = importHeaders[type];
  if (
    headers.length !== expected.length ||
    new Set(headers).size !== headers.length ||
    expected.some((key) => !headers.includes(key))
  ) {
    throw new Error(name + ": use the student or staff template headers.");
  }

  const dataRecords = records.slice(1);
  if (dataRecords.length > 1000) {
    throw new Error(name + ": use at most 1,000 data rows.");
  }

  const rows = dataRecords.map(({ line, cells }) => {
    if (cells.length > headers.length) {
      throw new Error(name + ": row " + line + " has extra columns.");
    }
    return {
      line,
      data: Object.fromEntries(
        headers.map((key, index) => [key, (cells[index] ?? "").trim()]),
      ),
    };
  });

  if (!rows.length) throw new Error(name + ": no data rows found.");
  return { name, type, rows };
}

export async function readImportFiles(files: File[]): Promise<ImportFile[]> {
  if (!files.length) throw new Error("Choose at least one file.");
  const parsed = [];
  let totalRows = 0;
  for (const file of files) {
    if (!file.size || file.size > 5 * 1024 * 1024)
      throw new Error(file.name + ": choose a nonempty file up to 5 MB.");
    const next = parseImportFile(file.name, await file.arrayBuffer());
    totalRows += next.rows.length;
    if (totalRows > 4000)
      throw new Error("Use at most 4,000 rows across the selected files.");
    parsed.push(next);
  }
  return parsed;
}
