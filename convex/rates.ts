import { Effect, Schedule } from "effect";
import { HttpClient } from "effect/http";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { isoTime, now, parseDate } from "./lib/dates";
import { parseIrsRates, rateFor, type MileageRate } from "./lib/irs";
import { act, type Act, describeCause, ownerAction, ownerQuery, privateAction, privateMutation, read, type Steps, write } from "./lib/run";

const IRS_URL = "https://www.irs.gov/tax-professionals/standard-mileage-rates";

export const allRates = Effect.map(
  read((ctx) => ctx.db.query("mileageRates").withIndex("by_start").collect()),
  (rows): MileageRate[] => rows.map(({ _id, _creationTime, ...rate }) => rate),
);

export const list = ownerQuery({
  args: { date: v.optional(v.string()) },
  handler: function* (args) {
    const rates = yield* allRates;
    const check = yield* read((ctx) => ctx.db.query("rateChecks").first());
    const date = args.date ? yield* parseDate(args.date) : null;
    return {
      unit: "cents per mile",
      rates: [...rates].reverse(),
      onDate: date === null ? null : {
        date,
        business: rateFor(rates, date, "business"),
        medical: rateFor(rates, date, "medical"),
        charity: rateFor(rates, date, "charity"),
      },
      sourceUrl: IRS_URL,
      lastCheckedAt: check ? isoTime(check.checkedAt) : null,
      lastSuccessAt: check?.lastSuccessAt ? isoTime(check.lastSuccessAt) : null,
      lastError: check?.error ?? null,
    };
  },
});

export const save = privateMutation({
  args: {
    rates: v.optional(
      v.array(
        v.object({
          start: v.string(),
          end: v.string(),
          business: v.number(),
          medical: v.number(),
          charity: v.number(),
          irsNotice: v.string(),
        }),
      ),
    ),
    error: v.optional(v.string()),
  },
  handler: function* (args) {
    const check = yield* read((ctx) => ctx.db.query("rateChecks").first());
    const checkedAt = yield* now;
    const next = { checkedAt, lastSuccessAt: args.rates ? checkedAt : check?.lastSuccessAt, error: args.error };
    if (check) yield* write((ctx) => ctx.db.patch(check._id, next));
    else yield* write((ctx) => ctx.db.insert("rateChecks", next));
    if (!args.rates?.length) return { changed: 0 };

    // Trips look their rate up when read, so replacing rows updates every past
    // deduction, including mid-year changes and provisional January trips.
    const oldest = args.rates[0].start;
    const incoming = new Map(args.rates.map((r) => [r.start, r]));
    let changed = 0;
    for (const row of yield* read((ctx) => ctx.db.query("mileageRates").withIndex("by_start", (q) => q.gte("start", oldest)).collect())) {
      const rate = incoming.get(row.start);
      incoming.delete(row.start);
      if (rate && (Object.keys(rate) as (keyof MileageRate)[]).every((k) => rate[k] === row[k])) continue;
      if (rate) yield* write((ctx) => ctx.db.replace(row._id, rate));
      else yield* write((ctx) => ctx.db.delete(row._id));
      changed++;
    }
    for (const rate of incoming.values()) {
      yield* write((ctx) => ctx.db.insert("mileageRates", rate));
      changed++;
    }
    return { changed };
  },
});

type Check = { ok: boolean; changed: number; error: string | null };

const fetchIrsRates = Effect.gen(function* () {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.filterStatusOk,
    HttpClient.retryTransient({ schedule: Schedule.exponential("1 second"), times: 3 }),
  );
  const response = yield* client.get(IRS_URL, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; shoebox-expenses/1.0)", Accept: "text/html" },
  });
  return yield* parseIrsRates(yield* response.text);
}).pipe(Effect.timeout("60 seconds"));

/** A failed check is written down and changes no rates. */
const checkIrs: Effect.Effect<Check, never, Act | HttpClient.HttpClient> = fetchIrsRates.pipe(
  Effect.flatMap((rates) => act((ctx) => ctx.runMutation(internal.rates.save, { rates }))),
  Effect.map(({ changed }): Check => ({ ok: true, changed, error: null })),
  Effect.catchCause((cause) => {
    const error = describeCause(cause);
    return act((ctx) => ctx.runMutation(internal.rates.save, { error })).pipe(
      Effect.as<Check>({ ok: false, changed: 0, error }),
      Effect.orDie,
    );
  }),
);

export const checkDaily = privateAction({
  args: {},
  handler: function* (): Steps<Check, Act | HttpClient.HttpClient> {
    return yield* checkIrs;
  },
});

export const checkNow = ownerAction({
  args: {},
  handler: function* (): Steps<Check, Act | HttpClient.HttpClient> {
    return yield* checkIrs;
  },
});
