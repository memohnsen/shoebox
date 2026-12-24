import { ConvexProvider, ConvexReactClient, useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReference, FunctionReturnType, OptionalRestArgs } from "convex/server";
import * as Effect from "effect/Effect";
import * as SecureStore from "expo-secure-store";
import { createContext, type ReactNode, use, useCallback, useMemo, useState } from "react";
import { attempt, start } from "./effect";

const convex = new ConvexReactClient(process.env.EXPO_PUBLIC_CONVEX_URL!, { unsavedChangesWarning: false });
export const SITE_URL = process.env.EXPO_PUBLIC_CONVEX_SITE_URL!;
const KEY = "shoebox-token";

type Session = { token: string | null; setToken: (token: string | null) => void };
/** iOS can refuse a stored key, for example after restoring a backup. Then just sign in again. */
const readToken = () =>
  Effect.runSync(Effect.try({ try: () => SecureStore.getItem(KEY), catch: (error) => error }).pipe(Effect.catch(() => Effect.succeed(null))));
const saveToken = (token: string | null) =>
  attempt(() => (token ? SecureStore.setItemAsync(KEY, token) : SecureStore.deleteItemAsync(KEY))).pipe(Effect.ignore);

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, set] = useState(readToken);
  const session = useMemo<Session>(
    () => ({
      token,
      setToken: (next) => {
        start(saveToken(next));
        set(next);
      },
    }),
    [token],
  );
  return (
    <ConvexProvider client={convex}>
      <SessionContext value={session}>{children}</SessionContext>
    </ConvexProvider>
  );
}

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider");
  return session;
}

type WithToken = { token: string };
type Args<F extends FunctionReference<any>> = Omit<F["_args"], "token">;

export function useOwnerQuery<F extends FunctionReference<"query", "public", WithToken & any>>(
  fn: F,
  args: Args<F> | "skip",
): FunctionReturnType<F> | undefined {
  const { token } = useSession();
  const full = args === "skip" || !token ? "skip" : { ...args, token };
  return useQuery(fn, ...([full] as unknown as OptionalRestArgs<F>));
}

function useWithToken<F extends FunctionReference<any>>(run: (args: any) => Promise<any>) {
  const { token } = useSession();
  return useCallback((args: Args<F>) => attempt<FunctionReturnType<F>>(() => run({ ...args, token: token ?? "" })), [run, token]);
}
export const useOwnerMutation = <F extends FunctionReference<"mutation", "public", any>>(fn: F) =>
  useWithToken<F>(useMutation(fn) as (args: any) => Promise<any>);
export const useOwnerAction = <F extends FunctionReference<"action", "public", any>>(fn: F) =>
  useWithToken<F>(useAction(fn) as (args: any) => Promise<any>);
