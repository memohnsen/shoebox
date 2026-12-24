import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

// Receives mail for the receipts address on Cloudflare and hands it to Shoebox.

class NotDelivered extends Data.TaggedError("NotDelivered") {}

const deliver = (raw, env) =>
  Effect.tryPromise({
    try: (signal) =>
      fetch(`${env.SHOEBOX_URL}/email`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.EMAIL_SECRET}` },
        body: raw,
        signal,
      }),
    catch: (cause) => new NotDelivered({ message: "Shoebox did not answer", cause }),
  }).pipe(
    Effect.flatMap((response) =>
      response.ok ? Effect.void : Effect.fail(new NotDelivered({ message: `Shoebox answered ${response.status}` })),
    ),
    Effect.timeout("20 seconds"),
    // Shoebox files each message once, so sending it again is safe.
    Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2 }),
  );

const receive = (message, env) =>
  Effect.gen(function* () {
    if (message.to.toLowerCase() !== env.ADDRESS.toLowerCase()) {
      return yield* Effect.sync(() => message.setReject("No such address"));
    }
    const raw = yield* Effect.promise(() => new Response(message.raw).arrayBuffer());
    yield* deliver(raw, env);
  });

export default {
  // A rejection makes the sending server try again later, so nothing is lost.
  email: (message, env) => Effect.runPromise(receive(message, env)),
};
