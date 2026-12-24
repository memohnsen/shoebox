import { Effect } from "effect";
import type { HttpClient } from "effect/http";
import { v } from "convex/values";
import type { Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { MAX_ROWS, TOO_MANY } from "./expenses";
import { now, parseDate, parseRange } from "./lib/dates";
import { deductionCents, rateFor, type MileageRate } from "./lib/irs";
import { drivingMiles, geocode, type Point } from "./lib/maps";
import { toDollars } from "./lib/money";
import {
  act, type Act, Caller, ownerAction, ownerMutation, ownerQuery, privateMutation, privateQuery, read, refuse, type Steps, write,
} from "./lib/run";
import { allRates } from "./rates";
import { milesSource, source, stop, tripKind } from "./schema";

type Stop = Infer<typeof stop>;
type Route = Pick<Doc<"trips">, "stops" | "roundTrip" | "miles" | "milesSource">;

export function tripDeduction(trip: Doc<"trips">, rates: MileageRate[]) {
  const rate = rateFor(rates, trip.date, trip.kind);
  return {
    centsPerMile: rate?.centsPerMile ?? null,
    provisional: rate?.provisional ?? false,
    cents: rate ? deductionCents(trip.miles, rate.centsPerMile) : 0,
  };
}

function present(trip: Doc<"trips">, rates: MileageRate[]) {
  const d = tripDeduction(trip, rates);
  return {
    id: trip._id,
    date: trip.date,
    purpose: trip.purpose,
    kind: trip.kind,
    stops: trip.stops,
    roundTrip: trip.roundTrip,
    miles: trip.miles,
    milesSource: trip.milesSource,
    irsCentsPerMile: d.centsPerMile,
    // True until the IRS publishes a rate for this date; the amount then updates itself.
    rateIsProvisional: d.provisional,
    deduction: toDollars(d.cents),
    vehicle: trip.vehicle ?? null,
    notes: trip.notes ?? null,
    source: trip.source,
    deleted: trip.deletedAt !== undefined,
  };
}
type Trip = ReturnType<typeof present>;

const find = Effect.fnUntraced(function* (id: Id<"trips">) {
  return (yield* read((ctx) => ctx.db.get(id))) ?? (yield* refuse("That trip does not exist."));
});
const show = Effect.fnUntraced(function* (id: Id<"trips">) {
  return present(yield* find(id), yield* allRates);
});

export const list = ownerQuery({
  args: {
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    search: v.optional(v.string()),
    kind: v.optional(tripKind),
    deleted: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: function* (args) {
    const { from, to } = yield* parseRange(args.from, args.to);
    const words = (args.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const rates = yield* allRates;
    const rows = yield* read((ctx) =>
      ctx.db
        .query("trips")
        .withIndex("by_date", (q) => q.gte("date", from).lte("date", to))
        .order("desc")
        .take(MAX_ROWS + 1),
    );
    if (rows.length > MAX_ROWS) return yield* refuse(TOO_MANY);
    const matches = rows.filter((t) => {
      if ((t.deletedAt !== undefined) !== (args.deleted ?? false)) return false;
      if (args.kind && t.kind !== args.kind) return false;
      const haystack = [t.purpose, t.notes, t.vehicle, ...t.stops.flatMap((s) => [s.label, s.address])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return words.every((w) => haystack.includes(w));
    });
    const offset = Math.max(0, args.offset ?? 0);
    const limit = Math.min(Math.max(1, args.limit ?? 50), 500);
    return {
      trips: matches.slice(offset, offset + limit).map((t) => present(t, rates)),
      matching: matches.length,
      matchingMiles: Math.round(matches.reduce((sum, t) => sum + t.miles, 0) * 10) / 10,
      matchingDeduction: toDollars(matches.reduce((sum, t) => sum + tripDeduction(t, rates).cents, 0)),
      nextOffset: offset + limit < matches.length ? offset + limit : null,
    };
  },
});

export const get = ownerQuery({
  args: { id: v.id("trips") },
  handler: function* (args) {
    return yield* show(args.id);
  },
});

export const raw = privateQuery({
  args: { id: v.id("trips") },
  handler: function* (args) {
    return yield* read((ctx) => ctx.db.get(args.id));
  },
});

type Place = { name: string; address: string; lat: number; lng: number };

/** Turns "Home", "123 Main St, Denver CO" or "39.7,-104.9" into map points. */
const resolveStops = Effect.fnUntraced(function* (stops: string[]) {
  if (stops.length < 2) return yield* refuse("A trip needs at least two stops: where you started and where you went.");
  if (stops.length > 25) return yield* refuse("A trip can have at most 25 stops.");
  const places: Place[] = yield* act((ctx) => ctx.runQuery(internal.places.all, {}));
  const resolved: (Stop & Point)[] = [];
  for (const text of stops) {
    const saved = places.find((p) => p.name.toLowerCase() === text.trim().toLowerCase());
    if (saved) resolved.push({ label: saved.name, address: saved.address, lat: saved.lat, lng: saved.lng });
    else resolved.push({ label: text.trim(), ...(yield* geocode(text, resolved.at(-1))) });
  }
  return resolved;
});

const parseMiles = (miles: number) =>
  miles > 0 && miles < 10_000
    ? Effect.succeed(Math.round(miles * 10) / 10)
    : refuse("miles must be more than 0 and less than 10,000.");

const measure = Effect.fnUntraced(function* (stops: (Stop & Point)[], roundTrip: boolean) {
  return yield* parseMiles(yield* drivingMiles(roundTrip ? [...stops, stops[0]] : stops));
});

/** Given miles, stops are kept as written and never sent to a map service. */
const plan = Effect.fnUntraced(function* (stops: string[], roundTrip: boolean, miles?: number) {
  if (miles !== undefined) {
    const kept: Stop[] = stops.map((s) => ({ address: s.trim() }));
    return { stops: kept, roundTrip, miles: yield* parseMiles(miles), milesSource: "manual" as const };
  }
  const points = yield* resolveStops(stops);
  return { stops: points as Stop[], roundTrip, miles: yield* measure(points, roundTrip), milesSource: "route" as const };
});

export const distance = ownerAction({
  args: { stops: v.array(v.string()), roundTrip: v.optional(v.boolean()) },
  handler: function* (args): Steps<{ miles: number; roundTrip: boolean; stops: Stop[] }, Act | HttpClient.HttpClient> {
    const { stops, miles, roundTrip } = yield* plan(args.stops, args.roundTrip ?? false);
    return { miles, roundTrip, stops };
  },
});

export const log = ownerAction({
  args: {
    date: v.string(),
    purpose: v.string(),
    stops: v.array(v.string()),
    roundTrip: v.optional(v.boolean()),
    miles: v.optional(v.number()),
    kind: v.optional(tripKind),
    vehicle: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: function* (args): Steps<Trip, Act | Caller | HttpClient.HttpClient> {
    const caller: Caller["Service"] = yield* Caller;
    const date: string = yield* parseDate(args.date);
    const purpose = args.purpose.trim();
    if (!purpose) return yield* refuse("The IRS wants a purpose for every trip. Say why you drove.");
    const route: Route = yield* plan(args.stops, args.roundTrip ?? false, args.miles);
    return yield* act((ctx) =>
      ctx.runMutation(internal.trips.insert, {
        ...route,
        date,
        purpose,
        kind: args.kind ?? "business",
        vehicle: args.vehicle?.trim() || undefined,
        notes: args.notes?.trim() || undefined,
        source: caller.kind === "app" ? "app" : "mcp",
      }),
    );
  },
});

export const insert = privateMutation({
  args: {
    date: v.string(),
    purpose: v.string(),
    kind: tripKind,
    stops: v.array(stop),
    roundTrip: v.boolean(),
    miles: v.number(),
    milesSource,
    vehicle: v.optional(v.string()),
    notes: v.optional(v.string()),
    source,
  },
  handler: function* (args) {
    return yield* show(yield* write((ctx) => ctx.db.insert("trips", args)));
  },
});

type Change = { stops?: string[]; roundTrip?: boolean; miles?: number };

/** The route after a change, or null when the change leaves the route alone. */
const reroute = Effect.fnUntraced(function* (trip: Doc<"trips">, change: Change) {
  const roundTrip = change.roundTrip ?? trip.roundTrip;
  if (change.stops) return yield* plan(change.stops, roundTrip, change.miles);
  if (change.miles !== undefined) {
    return { stops: trip.stops, roundTrip, miles: yield* parseMiles(change.miles), milesSource: "manual" as const };
  }
  if (roundTrip === trip.roundTrip) return null;
  const points = trip.stops.filter((s): s is Stop & Point => s.lat !== undefined && s.lng !== undefined);
  if (trip.milesSource === "manual" || points.length !== trip.stops.length) {
    return yield* refuse("This trip's miles were typed in. Pass the new miles along with roundTrip.");
  }
  return { stops: trip.stops, roundTrip, miles: yield* measure(points, roundTrip), milesSource: "route" as const };
});

const MAX_TRIES = 4;

export const update = ownerAction({
  args: {
    id: v.id("trips"),
    date: v.optional(v.string()),
    purpose: v.optional(v.string()),
    stops: v.optional(v.array(v.string())),
    roundTrip: v.optional(v.boolean()),
    miles: v.optional(v.number()),
    kind: v.optional(tripKind),
    vehicle: v.optional(v.union(v.string(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
  },
  handler: function* ({ id, stops, roundTrip, miles, ...rest }): Steps<Trip, Act | HttpClient.HttpClient> {
    if (rest.date !== undefined) yield* parseDate(rest.date);
    if (rest.purpose !== undefined && !rest.purpose.trim()) return yield* refuse("The IRS wants a purpose for every trip.");
    // Measuring takes seconds. If someone else changes the route meanwhile, our
    // miles would belong to a route that is gone, so look again and measure again.
    for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
      const trip: Doc<"trips"> | null = yield* act((ctx) => ctx.runQuery(internal.trips.raw, { id }));
      if (!trip) return yield* refuse("That trip does not exist.");
      const route: Route | null = yield* reroute(trip, { stops, roundTrip, miles });
      const updated: Trip | null = yield* act((ctx) =>
        ctx.runMutation(internal.trips.patch, {
          id,
          ...rest,
          ...(route && { route, basis: { stops: trip.stops, roundTrip: trip.roundTrip, miles: trip.miles, milesSource: trip.milesSource } }),
        }),
      );
      if (updated) return updated;
    }
    return yield* refuse("Someone else kept changing this trip. Look at it again, then retry.");
  },
});

const route = v.object({ stops: v.array(stop), roundTrip: v.boolean(), miles: v.number(), milesSource });
const sameRoute = (a: Route, b: Route) =>
  a.roundTrip === b.roundTrip &&
  a.miles === b.miles &&
  a.milesSource === b.milesSource &&
  a.stops.length === b.stops.length &&
  a.stops.every((s, i) => s.label === b.stops[i].label && s.address === b.stops[i].address && s.lat === b.stops[i].lat && s.lng === b.stops[i].lng);

/** Gives null, changing nothing, when the route is no longer the one the new miles were worked out from. */
export const patch = privateMutation({
  args: {
    id: v.id("trips"),
    route: v.optional(route),
    basis: v.optional(route),
    date: v.optional(v.string()),
    purpose: v.optional(v.string()),
    kind: v.optional(tripKind),
    vehicle: v.optional(v.union(v.string(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
  },
  handler: function* (args) {
    const trip = yield* find(args.id);
    if (args.basis && !sameRoute(trip, args.basis)) return null;
    // Only what was sent: patching with undefined would erase a field.
    const changes: Partial<Doc<"trips">> = { ...args.route };
    if (args.date !== undefined) changes.date = args.date;
    if (args.purpose !== undefined) changes.purpose = args.purpose.trim();
    if (args.kind !== undefined) changes.kind = args.kind;
    if (args.vehicle !== undefined) changes.vehicle = args.vehicle?.trim() || undefined;
    if (args.notes !== undefined) changes.notes = args.notes?.trim() || undefined;
    yield* write((ctx) => ctx.db.patch(args.id, changes));
    return yield* show(args.id);
  },
});

export const remove = ownerMutation({
  args: { id: v.id("trips") },
  handler: function* (args) {
    const trip = yield* find(args.id);
    // Deleting twice must not restart the 30 days.
    const deletedAt = trip.deletedAt ?? (yield* now);
    yield* write((ctx) => ctx.db.patch(trip._id, { deletedAt }));
    return { deleted: trip.purpose, restorableForDays: 30 };
  },
});

export const restore = ownerMutation({
  args: { id: v.id("trips") },
  handler: function* (args) {
    if (!(yield* read((ctx) => ctx.db.get(args.id)))) return yield* refuse("That trip does not exist, or was deleted more than 30 days ago.");
    yield* write((ctx) => ctx.db.patch(args.id, { deletedAt: undefined }));
    return yield* show(args.id);
  },
});
