import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { semesterNameFromTermCode } from "../api/utils/semester/termCode.js";

describe("semesterNameFromTermCode", () => {
  it("maps 4-digit odd and even BINUS term codes to Bluejack semester descriptions", () => {
    assert.equal(semesterNameFromTermCode("2610"), "Odd Semester 2026/2027");
    assert.equal(semesterNameFromTermCode(2620), "Even Semester 2026/2027");
    assert.equal(semesterNameFromTermCode(" 2510 "), "Odd Semester 2025/2026");
  });

  it("returns empty string for invalid or malformed term codes", () => {
    for (const invalid of ["", "1999", "2630", "abc", "261", "26100", null, undefined, {}]) {
      assert.equal(semesterNameFromTermCode(invalid), "", `expected empty for ${String(invalid)}`);
    }
  });
});
