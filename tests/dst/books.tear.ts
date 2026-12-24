import { type Choice, g, type Gen, generated, host, test } from "@anomaly/tear/mbt";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { attempt, closeWorld, DAY_MS, dieAt, irsPage, op, openWorld, passDay, type Problems, requireNone, runRound, type World } from "./world";

// What is read must always equal what was written: every total, the summary, the
// tax preparer's CSV, and each trip's miles against the route it says it took.

const MAX_STEPS = 24;
type Dies = { dieAt: number | null };
type Op =
  | { do: "spend"; cents: number; month: number; category: number }
  | { do: "correct"; expense: number; cents: number; month: number; category: number }
  | { do: "trash"; row: number; trip: boolean }
  | { do: "restore"; row: number; trip: boolean }
  | { do: "add category"; name: number }
  | { do: "rename category"; category: number; name: number }
  | { do: "drop category"; category: number }
  | ({ do: "drive"; from: number; to: number; roundTrip: boolean; month: number } & Dies)
  | ({ do: "reroute"; trip: number; from: number; to: number } & Dies)
  | ({ do: "one way or round"; trip: number; roundTrip: boolean } & Dies)
  | ({ do: "type miles"; trip: number; miles: number } & Dies)
  | ({ do: "save place"; name: number; at: number } & Dies)
  | ({ do: "move place"; place: number; name: number; at: number } & Dies)
  | ({ do: "irs publishes"; page: number } & Dies)
  | { do: "days"; days: number };

const pick = g.int(0, 4);
const month = g.int(1, 13); // 13 is next January, which the IRS has not covered yet.
const roundTrip = g.element([true, false]);
const trip = g.element([true, false]);
const OPS: [number, Gen<Op>][] = [
  [4, op<Op>({ do: "spend", cents: g.int(-500, 9999), month, category: pick })],
  [3, op<Op>({ do: "correct", expense: pick, cents: g.int(1, 9999), month, category: pick })],
  [2, op<Op>({ do: "trash", row: pick, trip })],
  [2, op<Op>({ do: "restore", row: pick, trip })],
  [2, op<Op>({ do: "add category", name: pick })],
  [1, op<Op>({ do: "rename category", category: pick, name: pick })],
  [2, op<Op>({ do: "drop category", category: pick })],
  [4, op<Op>({ do: "drive", from: pick, to: pick, roundTrip, month, dieAt })],
  [4, op<Op>({ do: "reroute", trip: g.int(0, 1), from: pick, to: pick, dieAt })],
  [4, op<Op>({ do: "one way or round", trip: g.int(0, 1), roundTrip, dieAt })],
  [1, op<Op>({ do: "type miles", trip: g.int(0, 1), miles: g.int(1, 50), dieAt })],
  [2, op<Op>({ do: "save place", name: pick, at: pick, dieAt })],
  [1, op<Op>({ do: "move place", place: pick, name: pick, at: pick, dieAt })],
  [2, op<Op>({ do: "irs publishes", page: g.int(0, 3), dieAt })],
  [1, op<Op>({ do: "days", days: g.element([1, 31]) })],
];

// A map where every road is straight, so a route's true length is easy to know.
type Dot = { lat?: number; lng?: number };
const METERS = 1609.344;
const milesBetween = (a: Dot, b: Dot) => Math.abs(a.lat! - b.lat!) + Math.abs(a.lng! - b.lng!);
const trueMiles = (t: Pick<Doc<"trips">, "stops" | "roundTrip">) => {
  const path = t.roundTrip ? [...t.stops, t.stops[0]] : t.stops;
  return Math.round(path.slice(1).reduce((sum, stop, i) => sum + milesBetween(path[i], stop), 0) * 10) / 10;
};

/** What irs.gov may show: the real page, next year added, a corrected rate, or a page we cannot read. */
const PAGES = [irsPage, withNextYear(irsPage), irsPage.replace("<td>76</td>", "<td>77</td>"), "<html>Down for maintenance</html>"];
function withNextYear(page: string) {
  const header = page.match(/<tr[\s\S]*?<\/tr>/i)![0];
  // Follow the page's own column order.
  const cells = [...header.matchAll(/<t[dh][\s\S]*?<\/t[dh]>/gi)].map(([cell]) =>
    /period/i.test(cell) ? "2027" : /business/i.test(cell) ? "78" : /charity/i.test(cell) ? "14" : /medical/i.test(cell) ? "24" : "IR-NEXT",
  );
  return page.replace(header, `${header}<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`);
}

const CATEGORIES = ["Meals", "travel", "Props", "props ", "Gear"];
const PLACES = ["Home", "home", "Office", "Bank", "Depot"];
const spot = (n: number) => `${40 + n}.5,${-100 - n * 3}.25`;
const day = (m: number) => (m === 13 ? "2027-01-15" : `2026-${String(m).padStart(2, "0")}-15`);

type Rows = {
  expenses: Doc<"expenses">[];
  trips: Doc<"trips">[];
  categories: Doc<"categories">[];
  places: Doc<"places">[];
  rates: Doc<"mileageRates">[];
};
/** A change to one part of a trip this round. `is` is unknown when the request died: it may or may not have been saved. */
type Edit = { trip: Id<"trips">; part: "stops" | "roundTrip"; to: string; is: string };
type App = { w: World; page: number; rows: Rows; broken: Problems; seen: Set<string>; knownRates: Set<string>; edits: Edit[] };

const partOf = (t: Doc<"trips">, part: Edit["part"]) => (part === "stops" ? t.stops.map((s) => s.label).join(" to ") : String(t.roundTrip));

/** A saved change that nothing else in the round touched must still be there at the end of it. */
const lostEdit = (edits: Edit[], trips: Doc<"trips">[]) => {
  const settled = edits.filter((e) => e.is === "done" && !edits.some((o) => o !== e && o.trip === e.trip && o.part === e.part));
  const lost = settled.find((e) => trips.some((t) => t._id === e.trip && partOf(t, e.part) !== e.to));
  return lost ? `${lost.part} was saved as ${lost.to}, then undone by another change` : null;
};

const readRows = (w: World): Promise<Rows> =>
  w.backend.run(async (ctx) => ({
    expenses: await ctx.db.query("expenses").collect(),
    trips: await ctx.db.query("trips").collect(),
    categories: await ctx.db.query("categories").collect(),
    places: await ctx.db.query("places").collect(),
    rates: await ctx.db.query("mileageRates").withIndex("by_start").collect(),
  }));

const ratesKey = (rows: Rows) => rows.rates.map((r) => `${r.start}..${r.end}=${r.business}/${r.medical}/${r.charity}`).join(" ");
const cents = (dollars: number) => Math.round(dollars * 100);
const repeats = (names: string[]) => names.find((name, i) => names.findIndex((o) => o.toLowerCase() === name.toLowerCase()) !== i) ?? null;
const unlike = (label: string, got: number, wanted: number) => (got === wanted ? null : `${label} says ${got}, the records say ${wanted}`);

async function look(app: App) {
  const { w } = app;
  const { token } = w;
  const rows = await readRows(w);
  const kept = rows.expenses.filter((e) => e.deletedAt === undefined);
  const spent = kept.reduce((sum, e) => sum + (e.totalCents ?? 0), 0);
  const driven = rows.trips.filter((t) => t.deletedAt === undefined);
  const range = { token, from: "2026-01-01", to: "2027-12-31" };
  const list = await w.backend.query(api.expenses.list, range);
  const trips = await w.backend.query(api.trips.list, range);
  const summary = await w.backend.query(api.reports.summary, range);
  const csv = async (kind: "expenses" | "mileage") => (await w.backend.query(internal.reports.rowsForExport, { kind, from: range.from, to: range.to })).slice(1);
  const csvSpent = (await csv("expenses")).reduce((sum, row) => sum + cents(Number(row[2])), 0);
  const csvMileage = (await csv("mileage")).reduce((sum, row) => sum + cents(Number(row[7])), 0);
  const categoryIds = new Set<string>(rows.categories.map((c) => c._id));
  const measured = rows.trips.filter((t) => t.milesSource === "route");
  const wrong = measured.find((t) => t.miles !== trueMiles(t));
  const found: Problems = {
    "list-total-is-right": unlike("the list", cents(list.matchingTotal), spent),
    "summary-total-is-right": unlike("the summary", cents(summary.spent), spent),
    "summary-adds-up": unlike("the categories", summary.byCategory.reduce((sum, c) => sum + cents(c.spent), 0), spent),
    "months-add-up": unlike("the months", summary.byMonth.reduce((sum, m) => sum + cents(m.spent), 0), spent),
    "csv-total-is-right": unlike("the CSV", csvSpent, spent),
    "nothing-is-missing": unlike("the list", list.matching, kept.length) ?? unlike("the trip list", trips.matching, driven.length),
    "mileage-agrees-everywhere":
      unlike("the summary", cents(summary.mileageDeduction), cents(trips.matchingDeduction)) ?? unlike("the CSV", csvMileage, cents(trips.matchingDeduction)),
    "miles-match-the-route": wrong ? `${wrong._id} says ${wrong.miles} miles, its route is ${trueMiles(wrong)}` : null,
    "no-trip-edit-is-lost": lostEdit(app.edits, rows.trips),
    "category-names-are-unique": repeats(rows.categories.map((c) => c.name)),
    "place-names-are-unique": repeats(rows.places.map((p) => p.name)),
    "no-expense-loses-its-category": rows.expenses.find((e) => e.categoryId && !categoryIds.has(e.categoryId))?._id ?? null,
    "rates-are-one-whole-page": app.knownRates.has(ratesKey(rows)) ? null : `the rates match no page the IRS published: ${ratesKey(rows)}`,
  };
  for (const [rule, problem] of Object.entries(found)) app.broken[rule] ??= problem;
  app.rows = rows;
  app.edits = [];
}

async function run(app: App, action: Op): Promise<string> {
  const { w, rows } = app;
  const { backend, token } = w;
  const at = <T>(list: T[], n: number): T | undefined => list[n % Math.max(1, list.length)];
  const nothing = "nothing there";
  const own = rows.categories.filter((c) => c.scheduleCLine === undefined);

  switch (action.do) {
    case "spend": {
      const expense = { merchant: "Shop", date: day(action.month), total: action.cents / 100, category: at(rows.categories, action.category)?.name };
      return (await attempt(w, () => backend.mutation(api.expenses.create, { token, expenses: [expense] }))).is;
    }
    case "correct": {
      const e = at(rows.expenses, action.expense);
      const category = at(own, action.category)?.name;
      return e ? (await attempt(w, () => backend.mutation(api.expenses.update, { token, id: e._id, total: action.cents / 100, date: day(action.month), category }))).is : nothing;
    }
    case "trash":
    case "restore": {
      const away = action.do === "trash";
      if (action.trip) {
        const t = at(rows.trips, action.row);
        return t ? (await attempt<unknown>(w, () => backend.mutation(away ? api.trips.remove : (api.trips.restore as any), { token, id: t._id }))).is : nothing;
      }
      const e = at(rows.expenses, action.row);
      return e ? (await attempt<unknown>(w, () => backend.mutation(away ? api.expenses.remove : (api.expenses.restore as any), { token, id: e._id }))).is : nothing;
    }
    case "add category":
      return (await attempt(w, () => backend.mutation(api.categories.create, { token, name: CATEGORIES[action.name] }))).is;
    case "rename category": {
      const c = at(own, action.category);
      return c ? (await attempt(w, () => backend.mutation(api.categories.update, { token, id: c._id, name: CATEGORIES[action.name] }))).is : nothing;
    }
    case "drop category": {
      const c = at(own, action.category);
      return c ? (await attempt(w, () => backend.mutation(api.categories.remove, { token, id: c._id }))).is : nothing;
    }
    case "drive": {
      const stops = [at(rows.places, action.from)?.name ?? spot(action.from), spot(action.to + 5)];
      return (await attempt(w, () => backend.action(api.trips.log, { token, date: day(action.month), purpose: "Work", stops, roundTrip: action.roundTrip }), action.dieAt)).is;
    }
    case "reroute":
    case "one way or round":
    case "type miles": {
      const t = at(rows.trips, action.trip);
      if (!t) return nothing;
      const stops = action.do === "reroute" ? [spot(action.from), spot(action.to + 5)] : [];
      const change = action.do === "reroute" ? { stops } : action.do === "type miles" ? { miles: action.miles } : { roundTrip: action.roundTrip };
      const { is } = await attempt(w, () => backend.action(api.trips.update, { token, id: t._id, ...change }), action.dieAt);
      if (action.do === "reroute") app.edits.push({ trip: t._id, part: "stops", to: stops.join(" to "), is });
      if (action.do === "one way or round") app.edits.push({ trip: t._id, part: "roundTrip", to: String(action.roundTrip), is });
      return is;
    }
    case "save place":
      return (await attempt(w, () => backend.action(api.places.create, { token, name: PLACES[action.name], address: spot(action.at) }), action.dieAt)).is;
    case "move place": {
      const p = at(rows.places, action.place);
      return p ? (await attempt(w, () => backend.action(api.places.update, { token, id: p._id, name: PLACES[action.name], address: spot(action.at) }), action.dieAt)).is : nothing;
    }
    case "irs publishes": {
      app.page = action.page;
      const check = await attempt(w, () => backend.action(api.rates.checkNow, { token }), action.dieAt);
      return check.is === "done" ? (check.value.ok ? "updated" : "kept the old rates") : check.is;
    }
    case "days":
      for (let i = 0; i < action.days; i++) await passDay(w);
      return "passed";
  }
}

async function note(app: App, action: Op) {
  const reply = await run(app, action);
  app.seen.add(`${action.do}: ${reply}`);
  return reply;
}

const app = host<App, Op, string, { problems: Problems; seen: string[] }>({
  clock: "virtual",
  open: async (ctx) => {
    const w = await openWorld(ctx.clock);
    const state: App = { w, page: 0, rows: null as never, broken: {}, seen: new Set(), knownRates: new Set(), edits: [] };
    w.fetch = (url) => {
      if (url.hostname === "www.irs.gov") return new Response(PAGES[state.page]);
      const dots = url.pathname.split("/").pop()!.split(";").map((pair) => ({ lng: Number(pair.split(",")[0]), lat: Number(pair.split(",")[1]) }));
      const miles = dots.slice(1).reduce((sum, dot, i) => sum + milesBetween(dots[i], dot), 0);
      return Response.json(miles > 0 ? { code: "Ok", routes: [{ distance: miles * METERS }] } : { code: "NoRoute" });
    };
    // Learn what each page alone turns the rates into. They can only ever be one of these.
    for (const page of [1, 2, 0]) {
      state.page = page;
      await attempt(w, () => w.backend.action(internal.rates.checkDaily, {}));
      state.knownRates.add(ratesKey(await readRows(w)));
    }
    state.rows = await readRows(w);
    return state;
  },
  scheduler: ({ w }) => w.gates,
  act: note,
  round: (state, actions) => runRound(actions, (action) => note(state, action), (action) => action.do === "days"),
  settle: async (state) => {
    await look(state);
    await state.w.clock.advanceMs(30_000);
  },
  observe: (state) => ({ problems: { ...state.broken }, seen: [...state.seen] }),
  close: ({ w }) => closeWorld(w),
});

export default test<Op, null, { app: typeof app }>({
  id: "books",
  description: "Totals, summaries, exports, categories, places, IRS rates and measured miles all agree with the records, whatever overlaps.",
  maxSteps: MAX_STEPS,
  concurrency: 3,
  hosts: { app },
  cover: {
    "drive: done": 60,
    "drive: died": 20,
    "reroute: done": 40,
    "one way or round: done": 40,
    "drop category: done": 10,
    "drop category: refused": 5,
    "irs publishes: updated": 40,
    "irs publishes: kept the old rates": 20,
  },
  choices: () => OPS.map(([weight, gen], i): Choice<Op> => generated(`op${i}`, gen, weight)),
  act(w, action) {
    w.hosts.app.send(action);
  },
  check(w) {
    for (const label of w.snapshots.app.seen) w.collect(label);
    requireNone(w.snapshots.app.problems);
  },
});
