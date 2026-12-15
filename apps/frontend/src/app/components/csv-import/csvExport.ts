const escapeCsvCell = (value: unknown): string => {
  const text = value == null ? "" : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
};

export function downloadCsvBackup(
  filename: string,
  headers: string[],
  rows: Record<string, unknown>[],
) {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) =>
      headers.map((header) => escapeCsvCell(row[header])).join(","),
    ),
  ];
  // Prepend a UTF-8 BOM so Excel opens accented characters (e.g. José) as UTF-8
  // instead of ANSI.
  const blob = new Blob(["\uFEFF" + lines.join("\n") + "\n"], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
