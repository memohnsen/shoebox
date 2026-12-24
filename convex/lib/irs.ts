import { Effect, Schema } from "effect";

export type MileageRate = {
  start: string;
  end: string;
  business: number;
  medical: number;
  charity: number;
  irsNotice: string;
};

export type TripKind = "business" | "medical" | "charity";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const pad = (n: number | string) => String(n).padStart(2, "0");

function cellText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|\u00a0/g, " ")
    .replace(/&ndash;|&#8211;|&mdash;|[\u2012-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Reads "2025", "2026 (July 1 - Dec. 31)" and "7/1/2022-12/31/2022". */
export function parsePeriod(text: string): { start: string; end: string } | null {
  const numeric = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*-\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (numeric) {
    const [, m1, d1, y1, m2, d2, y2] = numeric;
    return { start: `${y1}-${pad(m1)}-${pad(d1)}`, end: `${y2}-${pad(m2)}-${pad(d2)}` };
  }
  const named = text.match(/^(\d{4})\s*\(\s*([a-z]+)\.?\s+(\d{1,2})\s*-\s*([a-z]+)\.?\s+(\d{1,2})\s*\)/i);
  if (named) {
    const [, year, m1, d1, m2, d2] = named;
    const a = MONTHS.indexOf(m1.slice(0, 3).toLowerCase());
    const b = MONTHS.indexOf(m2.slice(0, 3).toLowerCase());
    if (a < 0 || b < 0) return null;
    return { start: `${year}-${pad(a + 1)}-${pad(d1)}`, end: `${year}-${pad(b + 1)}-${pad(d2)}` };
  }
  // A bare year, or a year with a footnote such as "2018 TCJA". Anything in
  // brackets that got this far is a period we failed to read.
  const year = text.match(/^(\d{4})(?![\d/])(?!.*\()/);
  return year ? { start: `${year[1]}-01-01`, end: `${year[1]}-12-31` } : null;
}

export class IrsPageChanged extends Schema.TaggedError<IrsPageChanged>()("IrsPageChanged", { message: Schema.String }) {}
const changed = (message: string) => Effect.fail(new IrsPageChanged({ message }));

/**
 * Parses the rate table on irs.gov. Fails rather than guess: a wrong rate would
 * silently change a tax deduction, while a failed check keeps the rates we have.
 */
export const parseIrsRates = Effect.fnUntraced(function* (html: string) {
  const table = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)]
    .map((m) => m[0])
    .find((t) => /business use/i.test(t) && /charity/i.test(t));
  if (!table) return yield* changed("The IRS page no longer has the mileage rate table.");

  const [header, ...body] = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) =>
    [...r[0].matchAll(/<t[dh][\s\S]*?<\/t[dh]>/gi)].map((c) => cellText(c[0])),
  );
  const column = (pattern: RegExp) => {
    const i = header.findIndex((h) => pattern.test(h));
    return i < 0 ? changed("The IRS mileage table changed its columns.") : Effect.succeed(i);
  };
  const at = yield* Effect.all({
    period: column(/period/i),
    business: column(/business/i),
    charity: column(/charity/i),
    medical: column(/medical/i),
    notice: column(/source/i),
  });

  const rates = yield* Effect.forEach(body, (row): Effect.Effect<MileageRate, IrsPageChanged> => {
    const range = parsePeriod(row[at.period] ?? "");
    if (!range) return changed(`Could not read the IRS period "${row[at.period]}".`);
    const cents = (i: number) => {
      const value = Number((row[i] ?? "").replace(/[^\d.]/g, "") || NaN);
      return value >= 5 && value <= 200
        ? Effect.succeed(value)
        : changed(`Unexpected IRS rate "${row[i]}" for ${row[at.period]}.`);
    };
    return Effect.map(
      Effect.all({ business: cents(at.business), medical: cents(at.medical), charity: cents(at.charity) }),
      (each) => ({ ...range, ...each, irsNotice: row[at.notice] ?? "" }),
    );
  });
  rates.sort((a, b) => a.start.localeCompare(b.start));
  if (rates.length < 5) return yield* changed("The IRS mileage table came back nearly empty.");
  if (rates.some((rate, i) => i > 0 && rate.start <= rates[i - 1].end)) {
    return yield* changed("The IRS mileage table has overlapping periods.");
  }
  return rates;
});

/** `rates` sorted by start. After the last published period the latest rate stands in, marked provisional. */
export function rateFor(rates: MileageRate[], date: string, kind: TripKind) {
  const exact = rates.find((r) => r.start <= date && date <= r.end);
  if (exact) return { centsPerMile: exact[kind], provisional: false };
  const last = rates[rates.length - 1];
  if (last && date > last.end) return { centsPerMile: last[kind], provisional: true };
  return null;
}

export function deductionCents(miles: number, centsPerMile: number): number {
  // Work in whole tenths so 10 mi x 72.5 is exact.
  return Math.round((Math.round(miles * 10) * Math.round(centsPerMile * 10)) / 100);
}
