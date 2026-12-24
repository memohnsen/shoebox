import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import { Alert } from "react-native";
import { errorText } from "./format";

/** Something went wrong, in words to show the owner. */
export class Problem extends Data.TaggedError("Problem")<{ message: string }> {}
export const problem = (message: string) => Effect.fail(new Problem({ message }));

/** The work behind a button. It has dealt with its own problems. */
export type Task = Effect.Effect<unknown>;

export const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => new Problem({ message: errorText(error) }) });

export const orAlert =
  (title: string) =>
  <A>(work: Effect.Effect<A, Problem>): Task =>
    Effect.catch(work, ({ message }) => Effect.sync(() => Alert.alert(title, message)));

/** Starts a task and leaves it running. */
export const start = (task: Task) => void Effect.runFork(task);
