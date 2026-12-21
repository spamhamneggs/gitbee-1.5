/**
 * The Bluejack semester description for a BINUS term code such as 2610
 * (2026, term 10 = Odd) or 2620 (term 20 = Even); "" when the code doesn't parse.
 */
export function semesterNameFromTermCode(raw: unknown): string {
    if (typeof raw !== "string" && typeof raw !== "number") return "";
    const trimmed = String(raw).trim();
    if (!/^\d{4}$/.test(trimmed)) return "";
    const numericRaw = Number(trimmed);
    const year = 2000 + Math.floor(numericRaw / 100);
    const termPart = numericRaw % 100;
    if (termPart === 10) return `Odd Semester ${year}/${year + 1}`;
    if (termPart === 20) return `Even Semester ${year}/${year + 1}`;
    return "";
}
