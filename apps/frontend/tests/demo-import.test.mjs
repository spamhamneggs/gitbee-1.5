import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import ts from "typescript";

const source = await readFile(
  new URL("../src/app/data-demo/readImportFiles.ts", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText;
const { parseImportFile, readImportFiles } = await import(
  "data:text/javascript;base64," + Buffer.from(compiled).toString("base64")
);
const bytes = (value) => Uint8Array.from(value).buffer;
const csv = (value) => bytes(Buffer.from(value));
const headers = "nim,name,email,binusian_id,major_code,password";

test("the demo CSV files produce matching student/staff JSON without losing IDs", async () => {
  for (const [type, count] of [
    ["student", 8],
    ["staff", 6],
  ]) {
    const name = type + "-sample.csv";
    const data = await readFile(
      new URL("../../backend/samples/demo/" + name, import.meta.url),
    );
    const result = parseImportFile(name, bytes(data));
    assert.equal(result.type, type);
    assert.equal(result.rows.length, count);
  }
});

test("quoted CSV cells, Unicode, blank IDs and leading zeroes survive parsing", () => {
  const result = parseImportFile(
    "students.csv",
    csv(headers + '\n001234,"Ana, Āda",ana@example.test,,CS,secret\n'),
  );
  assert.equal(result.rows[0].data.nim, "001234");
  assert.equal(result.rows[0].data.name, "Ana, Āda");
  assert.equal(result.rows[0].data.binusian_id, "");
  assert.equal(result.rows[0].line, 2);
});

test("invalid headers, non-CSV extensions, and oversized files are rejected", async () => {
  assert.throws(
    () => parseImportFile("bad.csv", csv("name,name\na,b")),
    /template headers/,
  );
  assert.throws(() => parseImportFile("bad.pdf", csv("hello")), /choose a CSV/);
  assert.throws(
    () => parseImportFile("legacy.xlsx", csv(headers + "\n1,A,a@example.test,,CS,secret")),
    /choose a CSV/,
  );
  assert.throws(
    () => parseImportFile("empty.csv", new ArrayBuffer(0)),
    /nonempty/,
  );
  assert.throws(
    () => parseImportFile("large.csv", new ArrayBuffer(5 * 1024 * 1024 + 1)),
    /5 MB/,
  );
  assert.throws(
    () =>
      parseImportFile(
        "many.csv",
        csv(
          headers +
            "\n" +
            new Array(1001).fill("1,A,a@example.test,,CS,secret").join("\n"),
        ),
      ),
    /1,000/,
  );
  await assert.rejects(() => readImportFiles([]), /at least one/);
  await assert.rejects(
    () =>
      readImportFiles([
        {
          name: "too-large.csv",
          size: 5 * 1024 * 1024 + 1,
          arrayBuffer() {
            assert.fail("Oversized files must be rejected before reading");
          },
        },
      ]),
    /5 MB/,
  );
});

test("accepts more than four files and bounds their combined row count", async () => {
  const small = new File(
    [headers + "\n001,Ada,ada@example.test,,CS,secret"],
    "student.csv",
  );
  assert.equal((await readImportFiles(new Array(6).fill(small))).length, 6);
  const large = new File(
    [
      headers +
        "\n" +
        new Array(1000).fill("001,Ada,ada@example.test,,CS,secret").join("\n"),
    ],
    "students.csv",
  );
  await assert.rejects(
    () => readImportFiles(new Array(5).fill(large)),
    /4,000 rows/,
  );
});

test("skips blank lines and keeps physical source row numbers", () => {
  const sparse = parseImportFile(
    "sparse.csv",
    csv(
      headers +
        "\n001,Ada,ada@example.test,,CS,secret\n\n\n002,Bea,bea@example.test,,CS,secret\n",
    ),
  );
  assert.deepEqual(
    sparse.rows.map((row) => row.line),
    [2, 5],
  );
});

test("names non-UTF-8 CSV files and tells the user how to save them", () => {
  const invalid = Buffer.concat([
    Buffer.from(headers + "\n001,Andr"),
    Buffer.from([0xe9]),
    Buffer.from(",a@example.test,,CS,secret"),
  ]);
  assert.throws(
    () => parseImportFile("excel-export.csv", bytes(invalid)),
    /excel-export.csv: save CSV files using UTF-8 encoding/,
  );
});

test("accepts semicolon-separated Excel CSVs without splitting quoted cells", () => {
  const parsed = parseImportFile(
    "regional.csv",
    csv(
      headers.replaceAll(",", ";") +
        '\n001;"Ana; Ada";ana@example.test;;CS;secret',
    ),
  );
  assert.equal(parsed.rows[0].data.name, "Ana; Ada");
});
