import { type convexTest } from "convex-test";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { Effect } from "effect";
import { Refused } from "../convex/lib/run";

export type Backend = ReturnType<typeof convexTest>;
type Fn<Kind extends "query" | "mutation" | "action"> = FunctionReference<Kind, any, any, any>;

/** A call into the backend. A refusal is a typed failure; anything else that throws is a bug and dies. */
const call = <A>(run: () => Promise<A>): Effect.Effect<A, Refused> =>
  Effect.tryPromise({ try: run, catch: (error) => error }).pipe(
    Effect.catch((error) =>
      error instanceof ConvexError && typeof error.data === "string" ? Effect.fail(new Refused({ message: error.data })) : Effect.die(error),
    ),
  );

export const client = (backend: Backend) => ({
  backend,
  query: <F extends Fn<"query">>(fn: F, args: FunctionArgs<F>) => call<FunctionReturnType<F>>(() => backend.query(fn, ...([args] as unknown as never))),
  mutation: <F extends Fn<"mutation">>(fn: F, args: FunctionArgs<F>) => call<FunctionReturnType<F>>(() => backend.mutation(fn, ...([args] as unknown as never))),
  action: <F extends Fn<"action">>(fn: F, args: FunctionArgs<F>) => call<FunctionReturnType<F>>(() => backend.action(fn, ...([args] as unknown as never))),
  fetch: (path: string, init?: RequestInit) => call(() => backend.fetch(path, init)),
});
export type Client = ReturnType<typeof client>;

/** The words of a refusal. Fails the test if the call went through. */
export const refusal = <A>(effect: Effect.Effect<A, Refused>) => Effect.map(Effect.flip(effect), (refused) => refused.message);
