import { Effect } from "effect";
import type { HttpClient } from "effect/http";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { geocode } from "./lib/maps";
import { act, type Act, ownerAction, ownerMutation, ownerQuery, privateMutation, privateQuery, read, refuse, type Steps, write } from "./lib/run";
import { point } from "./schema";

type Place = { id: Id<"places">; name: string; address: string; lat: number; lng: number };

const present = (p: Doc<"places">): Place => ({ id: p._id, name: p.name, address: p.address, lat: p.lat, lng: p.lng });
const rows = read((ctx) => ctx.db.query("places").withIndex("by_name").collect());

const find = Effect.fnUntraced(function* (id: Id<"places">) {
  return (yield* read((ctx) => ctx.db.get(id))) ?? (yield* refuse("That place does not exist."));
});

/** Names are how trips refer to places, so two places never share one. */
const parseNewName = Effect.fnUntraced(function* (name: string, except?: Id<"places">) {
  const clean = name.trim();
  if (!clean) return yield* refuse("A place needs a name.");
  const clash = (yield* rows).find((p) => p._id !== except && p.name.toLowerCase() === clean.toLowerCase());
  return clash ? yield* refuse(`There is already a place called "${clash.name}".`) : clean;
});

export const list = ownerQuery({
  args: {},
  handler: function* () {
    return (yield* rows).map(present);
  },
});

export const all = privateQuery({
  args: {},
  handler: function* () {
    return (yield* rows).map(present);
  },
});

export const insert = privateMutation({
  args: { name: v.string(), point },
  handler: function* (args) {
    const name = yield* parseNewName(args.name);
    return present(yield* find(yield* write((ctx) => ctx.db.insert("places", { name, ...args.point }))));
  },
});

export const patch = privateMutation({
  args: { id: v.id("places"), name: v.optional(v.string()), point: v.optional(point) },
  handler: function* (args) {
    yield* find(args.id);
    const name = args.name === undefined ? undefined : yield* parseNewName(args.name, args.id);
    yield* write((ctx) => ctx.db.patch(args.id, { ...(name && { name }), ...args.point }));
    return present(yield* find(args.id));
  },
});

export const create = ownerAction({
  args: { name: v.string(), address: v.string() },
  handler: function* (args): Steps<Place, Act | HttpClient.HttpClient> {
    const found = yield* geocode(args.address);
    return yield* act((ctx) => ctx.runMutation(internal.places.insert, { name: args.name, point: found }));
  },
});

export const update = ownerAction({
  args: { id: v.id("places"), name: v.optional(v.string()), address: v.optional(v.string()) },
  handler: function* (args): Steps<Place, Act | HttpClient.HttpClient> {
    const found = args.address === undefined ? undefined : yield* geocode(args.address);
    return yield* act((ctx) => ctx.runMutation(internal.places.patch, { id: args.id, name: args.name, point: found }));
  },
});

export const remove = ownerMutation({
  args: { id: v.id("places") },
  handler: function* (args) {
    const row = yield* find(args.id);
    yield* write((ctx) => ctx.db.delete(row._id));
    return { deleted: row.name };
  },
});
