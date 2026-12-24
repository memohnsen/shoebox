import { Cause, Clock, Context, Effect, Exit, Option, Schema } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { MixedScheduler } from "effect/Scheduler";
import { ConvexError, v } from "convex/values";
import type { ObjectType, PropertyValidators, VString } from "convex/values";
import type { RegisteredAction, RegisteredMutation, RegisteredQuery } from "convex/server";
import { internal } from "../_generated/api";
import {
  action, httpAction, internalAction, internalMutation, internalQuery, mutation, query,
  type ActionCtx, type MutationCtx, type QueryCtx,
} from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { sha256Hex } from "./crypto";

// Every Convex function here is an Effect. This file is the only place where
// Effects are run and where Convex's promises are turned into Effects.

/** Something the caller asked for that cannot be done, in words they can act on. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { message: Schema.String }) {}
export const refuse = (message: string) => Effect.fail(new Refused({ message }));

/** Who is asking: a phone, an access key or a connected agent. */
export class Caller extends Context.Service<Caller, { id: Id<"tokens">; kind: "app" | "mcp" | "oauth" }>()("shoebox/Caller") {}
/** Reading inside one query or mutation. */
export class Db extends Context.Service<Db, QueryCtx>()("shoebox/Db") {}
/** Writing inside one mutation. All of a mutation's writes happen, or none do. */
export class Tx extends Context.Service<Tx, MutationCtx>()("shoebox/Tx") {}
/** An action's access to queries, mutations and storage. Each use commits by itself. */
export class Act extends Context.Service<Act, ActionCtx>()("shoebox/Act") {}

export const read = <A>(use: (ctx: QueryCtx) => Promise<A>) => Effect.flatMap(Db, (ctx) => Effect.promise(() => use(ctx)));
export const write = <A>(use: (ctx: MutationCtx) => Promise<A>) => Effect.flatMap(Tx, (ctx) => Effect.promise(() => use(ctx)));

const isRefusal = (error: unknown): error is { data: string } =>
  typeof error === "object" && error !== null && "data" in error && typeof error.data === "string";

export const act = <A>(use: (ctx: ActionCtx) => Promise<A>): Effect.Effect<A, Refused, Act> =>
  Effect.flatMap(Act, (ctx) =>
    Effect.tryPromise({ try: () => use(ctx), catch: (error) => error }).pipe(
      Effect.catch((error) => (isRefusal(error) ? refuse(error.data) : Effect.die(error))),
    ),
  );

/** What went wrong, for an agent or a log line. */
export const describeCause = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  if (isRefusal(error)) return error.data;
  return error instanceof Error ? error.message : String(error);
};

// Convex forbids timers in queries and mutations, so fibers take turns on microtasks.
const microtasks = new MixedScheduler("async", (task) => {
  let cancelled = false;
  void Promise.resolve().then(() => {
    if (!cancelled) task();
  });
  return () => {
    cancelled = true;
  };
});

async function run<A>(effect: Effect.Effect<A, Refused>): Promise<A> {
  const exit = await Effect.runPromiseExit(effect, { scheduler: microtasks });
  if (Exit.isSuccess(exit)) return exit.value;
  const refused = Cause.findErrorOption(exit.cause);
  if (Option.isSome(refused)) throw new ConvexError(refused.value.message);
  throw Cause.squash(exit.cause);
}

/** The body of a handler: a generator that yields Effects needing at most `R`. */
export type Steps<A, R = never> = Generator<Effect.Effect<any, Refused, R>, A, never>;
type Handler<Args extends PropertyValidators, A, R> = { args: Args; handler: (args: ObjectType<Args>) => Steps<A, R> };
type Owned<Args> = Args & { token: VString };
type Web = HttpClient.HttpClient;

const inDb = (ctx: QueryCtx) => Context.make(Db, ctx);
const inTx = (ctx: MutationCtx) => Context.make(Db, ctx as QueryCtx).pipe(Context.add(Tx, ctx));
const online = <A, R>(steps: () => Steps<A, R>, services: Context.Context<R>) =>
  run(Effect.gen(steps).pipe(Effect.provideContext(services), Effect.provide(FetchHttpClient.layer)) as Effect.Effect<A, Refused>);

/** The live access behind a token. Refresh tokens can only be traded for a new one. */
export const findCaller = Effect.fnUntraced(function* (token: string) {
  const hash = yield* sha256Hex(token);
  const row = yield* read((ctx) => ctx.db.query("tokens").withIndex("by_hash", (q) => q.eq("hash", hash)).unique());
  const now = yield* Clock.currentTimeMillis;
  if (!row || row.kind === "refresh" || (row.expiresAt !== undefined && row.expiresAt < now)) return null;
  return { id: row._id, kind: row.kind, lastUsedAt: row.lastUsedAt };
});

const NOT_SIGNED_IN = "Not signed in, or this access key was revoked.";
const signedIn = (token: string) => Effect.flatMap(findCaller(token), (caller) => (caller ? Effect.succeed(caller) : refuse(NOT_SIGNED_IN)));

// Public functions all take the caller's token and check it before anything else.
// The iOS app and the MCP server call the same ones, so there is one door to guard.

export const ownerQuery = <Args extends PropertyValidators, A>(def: Handler<Args, A, Db | Caller>) =>
  query({
    args: { ...def.args, token: v.string() },
    handler: (ctx: QueryCtx, { token, ...args }: any) =>
      run(
        signedIn(token).pipe(
          Effect.flatMap((caller) => Effect.gen(() => def.handler(args)).pipe(Effect.provideService(Caller, caller))),
          Effect.provideContext(inDb(ctx)),
        ),
      ),
  }) as unknown as RegisteredQuery<"public", ObjectType<Owned<Args>>, Promise<A>>;

export const ownerMutation = <Args extends PropertyValidators, A>(def: Handler<Args, A, Db | Tx | Caller>) =>
  mutation({
    args: { ...def.args, token: v.string() },
    handler: (ctx: MutationCtx, { token, ...args }: any) =>
      run(
        signedIn(token).pipe(
          Effect.flatMap((caller) => Effect.gen(() => def.handler(args)).pipe(Effect.provideService(Caller, caller))),
          Effect.provideContext(inTx(ctx)),
        ),
      ),
  }) as unknown as RegisteredMutation<"public", ObjectType<Owned<Args>>, Promise<A>>;

export const ownerAction = <Args extends PropertyValidators, A>(def: Handler<Args, A, Act | Caller | Web>) =>
  action({
    args: { ...def.args, token: v.string() },
    handler: (ctx: ActionCtx, { token, ...args }: any) =>
      online(function* (): Steps<A, Act | Web> {
        const caller = yield* act((c) => c.runQuery(internal.auth.verify, { token }));
        if (!caller) return yield* refuse(NOT_SIGNED_IN);
        return yield* Effect.gen(() => def.handler(args)).pipe(Effect.provideService(Caller, caller));
      }, Context.make(Act, ctx) as Context.Context<Act | Web>),
  }) as unknown as RegisteredAction<"public", ObjectType<Owned<Args>>, Promise<A>>;

/** A mutation anyone may call. Only for signing in. */
export const openMutation = <Args extends PropertyValidators, A>(def: Handler<Args, A, Db | Tx>) =>
  mutation({ args: def.args, handler: (ctx: MutationCtx, args: any) => run(Effect.gen(() => def.handler(args)).pipe(Effect.provideContext(inTx(ctx)))) }) as unknown as
    RegisteredMutation<"public", ObjectType<Args>, Promise<A>>;

export const privateQuery = <Args extends PropertyValidators, A>(def: Handler<Args, A, Db>) =>
  internalQuery({ args: def.args, handler: (ctx: QueryCtx, args: any) => run(Effect.gen(() => def.handler(args)).pipe(Effect.provideContext(inDb(ctx)))) }) as unknown as
    RegisteredQuery<"internal", ObjectType<Args>, Promise<A>>;

export const privateMutation = <Args extends PropertyValidators, A>(def: Handler<Args, A, Db | Tx>) =>
  internalMutation({ args: def.args, handler: (ctx: MutationCtx, args: any) => run(Effect.gen(() => def.handler(args)).pipe(Effect.provideContext(inTx(ctx)))) }) as unknown as
    RegisteredMutation<"internal", ObjectType<Args>, Promise<A>>;

export const privateAction = <Args extends PropertyValidators, A>(def: Handler<Args, A, Act | Web>) =>
  internalAction({ args: def.args, handler: (ctx: ActionCtx, args: any) => online(() => def.handler(args), Context.make(Act, ctx) as Context.Context<Act | Web>) }) as unknown as
    RegisteredAction<"internal", ObjectType<Args>, Promise<A>>;

export const endpoint = (handler: (request: Request) => Steps<Response, Act | Web>) =>
  httpAction((ctx, request) => online(() => handler(request), Context.make(Act, ctx) as Context.Context<Act | Web>));
