const MONTHS: Record<string, string> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

export function collapse(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

export function isoDate(year: string, month: string, day: string): string | null {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  return `${year}-${month}-${day.padStart(2, "0")}`;
}

/** Dates from a sentence that itself says the fact was checked, rechecked, or updated. */
export function datesInCheckStatement(text: string): string[] {
  if (!/checked|rechecked|updated/i.test(text)) return [];
  const found: string[] = [];
  const months =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\b/gi;
  for (const match of text.matchAll(months)) {
    const month = MONTHS[match[1].toLowerCase()];
    const iso = isoDate(match[3], month, match[2]);
    if (iso) found.push(iso);
  }
  for (const match of text.matchAll(/checked\s+(20\d{2})-(\d{2})-(\d{2})/gi)) {
    const iso = isoDate(match[1], match[2], match[3]);
    if (iso) found.push(iso);
  }
  return found;
}

export function latestDate(dates: string[]): string | null {
  if (dates.length === 0) return null;
  return [...dates].sort().at(-1) ?? null;
}
