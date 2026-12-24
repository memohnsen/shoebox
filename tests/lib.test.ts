import { describe, expect, it, test } from "@effect/vitest";
import { Effect } from "effect";
import irsPage from "./fixtures/irs-standard-mileage-rates.html?raw";
import { parseDate, shiftDate } from "../convex/lib/dates";
import { detectType } from "../convex/lib/fileType";
import { guessFromEmail, htmlToText } from "../convex/lib/guess";
import { deductionCents, parseIrsRates, parsePeriod, rateFor } from "../convex/lib/irs";
import { csv } from "../convex/reports";
import { refusal } from "./client";

describe("IRS rates", () => {
  const rates = Effect.runSync(parseIrsRates(irsPage));

  test("reads every period on the real page", () => {
    expect(rates).toHaveLength(19);
    expect(rates.at(-1)).toEqual({ start: "2026-07-01", end: "2026-12-31", business: 76, medical: 23.5, charity: 14, irsNotice: "IR-2026-29" });
    expect(rates[0].start).toBe("2011-01-01");
  });

  test("uses the rate for the day driven, across a mid-year change", () => {
    expect(rateFor(rates, "2026-06-30", "business")).toEqual({ centsPerMile: 72.5, provisional: false });
    expect(rateFor(rates, "2026-07-01", "business")).toEqual({ centsPerMile: 76, provisional: false });
    expect(rateFor(rates, "2022-03-01", "medical")).toEqual({ centsPerMile: 18, provisional: false });
  });

  test("marks dates the IRS has not covered yet as provisional", () => {
    expect(rateFor(rates, "2027-01-02", "business")).toEqual({ centsPerMile: 76, provisional: true });
    expect(rateFor(rates, "2009-01-02", "business")).toBeNull();
  });

  it.effect("refuses a page it does not understand", () => Effect.gen(function* () {
    const problem = (html: string) => Effect.map(Effect.flip(parseIrsRates(html)), (error) => error.message);
    expect(yield* problem("<html>Maintenance</html>")).toMatch(/no longer has/);
    expect(yield* problem(irsPage.replace("<td>76</td>", "<td>7600</td>"))).toMatch(/Unexpected IRS rate/);
    expect(yield* problem(irsPage.replace("2026 (July&nbsp;1 – Dec.&nbsp;31)", "2026 (second half)"))).toMatch(/Could not read/);
  }));

  test("reads period formats", () => {
    expect(parsePeriod("2027")).toEqual({ start: "2027-01-01", end: "2027-12-31" });
    expect(parsePeriod("2018 TCJA")).toEqual({ start: "2018-01-01", end: "2018-12-31" });
    expect(parsePeriod("7/1/2022-12/31/2022")).toEqual({ start: "2022-07-01", end: "2022-12-31" });
    expect(parsePeriod("later")).toBeNull();
  });

  test("computes to the cent", () => {
    expect(deductionCents(10, 72.5)).toBe(725);
    expect(deductionCents(12.3, 76)).toBe(935); // 934.8
    expect(deductionCents(0.1, 65.5)).toBe(7);
  });
});

it.effect("dates", () => Effect.gen(function* () {
  expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
  expect(yield* parseDate("2028-02-29")).toBe("2028-02-29");
  expect(yield* refusal(parseDate("2026-02-30"))).toMatch(/real date/);
  expect(yield* refusal(parseDate("12/24/2026", "from"))).toMatch(/^from must be/);
}));

test("file types come from the bytes", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  expect(detectType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "text/html")).toBe("image/jpeg");
  expect(detectType(bytes("%PDF-1.7"), "")).toBe("application/pdf");
  expect(detectType(bytes("\0\0\0\x18ftypheic"), "")).toBe("image/heic");
  expect(detectType(bytes("MZ program"), "application/octet-stream")).toBeNull();
});

test("guesses a draft from a forwarded email", () => {
  const text = htmlToText(
    "<p>---------- Forwarded message ---------<br>From: <b>Blue Bottle Coffee</b> &lt;receipts@bluebottle.com&gt;<br>Date: Fri, Dec 18, 2026 at 3:04 PM</p><tr><td>Subtotal</td><td>$1,010.00</td></tr><tr><td>Total</td><td>$1,234.50</td></tr>",
  );
  expect(guessFromEmail({ from: "me@example.com", subject: "Fwd: Your receipt", text, receivedOn: "2026-12-24" })).toEqual({
    merchant: "Blue Bottle Coffee",
    date: "2026-12-18",
    total: 1234.5,
    notes: "Your receipt",
  });
  expect(guessFromEmail({ from: "billing@acme.co", subject: "Hi", text: "nothing here", receivedOn: "2026-12-24" })).toMatchObject({
    merchant: "Acme",
    total: undefined,
  });
});

test("csv quotes text and defuses formulas", () => {
  expect(csv([["a,b", 'say "hi"', "=1+1", -5, null]])).toBe(`"a,b","say ""hi""",'=1+1,-5,\r\n`);
});
