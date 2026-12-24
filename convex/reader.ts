"use node";

import { Effect } from "effect";
import PostalMime from "postal-mime";
import { extractText, getDocumentProxy } from "unpdf";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { storeFile } from "./files";
import { isoTime } from "./lib/dates";
import { guessFromEmail, htmlToText } from "./lib/guess";
import { act, type Act, describeCause, ownerAction, privateAction, refuse, type Steps } from "./lib/run";

const MAX_TEXT = 60_000;
const TINY_IMAGE_BYTES = 20_000;

/** The words in a PDF, email or text file. Empty for photos, scanned PDFs, and PDFs that are damaged or locked. */
const textOf = (bytes: Uint8Array, contentType: string) => {
  if (contentType === "application/pdf") {
    return Effect.tryPromise(async () => extractText(await getDocumentProxy(bytes.slice()), { mergePages: true })).pipe(
      Effect.timeout("60 seconds"),
      Effect.map(({ text }) => text.trim()),
      Effect.catchCause(() => Effect.succeed("")),
    );
  }
  if (!contentType.startsWith("text/")) return Effect.succeed("");
  const raw = new TextDecoder().decode(bytes);
  return Effect.succeed(contentType === "text/html" ? htmlToText(raw) : raw);
};

type View = { id: Id<"files">; name: string; contentType: string; size: number; url: string | null; text: string | null };

/** A receipt file ready for an agent to read: its link, and its text when it has any. */
export const view = ownerAction({
  args: { id: v.id("files") },
  handler: function* (args): Steps<View, Act> {
    const file: Doc<"files"> | null = yield* act((ctx) => ctx.runQuery(internal.files.load, { id: args.id }));
    if (!file) return yield* refuse("That receipt file does not exist.");
    const blob: Blob | null = file.contentType.startsWith("image/") ? null : yield* act((ctx) => ctx.storage.get(file.storageId));
    const text: string = blob ? yield* textOf(new Uint8Array(yield* act(() => blob.arrayBuffer())), file.contentType) : "";
    return {
      id: file._id,
      name: file.name,
      contentType: file.contentType,
      size: file.size,
      url: yield* act((ctx) => ctx.storage.getUrl(file.storageId)),
      text: text.slice(0, MAX_TEXT) || null,
    };
  },
});

/** Saves what is attached and drafts an expense for the agent to finish. */
const fileEmail = Effect.fnUntraced(function* (email: Doc<"emails">, rawStorageId: Id<"_storage">) {
  const raw = yield* act((ctx) => ctx.storage.get(rawStorageId));
  if (!raw) return yield* refuse("The original email is no longer stored.");
  const message = yield* act(async () => PostalMime.parse(await raw.arrayBuffer()));
  const html = message.html ?? "";
  const text = message.text?.trim() || htmlToText(html);

  const skipped: string[] = [];
  const fileIds: Id<"files">[] = [];
  const words = [text];
  for (const a of message.attachments) {
    const bytes = new Uint8Array(typeof a.content === "string" ? new TextEncoder().encode(a.content) : a.content);
    const name = a.filename ?? "attachment";
    // Logos and tracking pixels, not receipts.
    if ((a.disposition === "inline" || a.related) && a.mimeType.startsWith("image/") && bytes.length < TINY_IMAGE_BYTES) continue;
    // A file we refuse is left out and named. Anything else that breaks fails the whole try, which runs again.
    yield* storeFile({ bytes, name, claimedType: a.mimeType, source: "email" }).pipe(
      Effect.flatMap((saved) => {
        if (!fileIds.includes(saved.fileId)) fileIds.push(saved.fileId);
        return Effect.map(textOf(bytes, saved.contentType), (found) => void words.push(found));
      }),
      Effect.catchTag("Refused", (refused) => Effect.sync(() => void skipped.push(`${name}: ${refused.message}`))),
    );
  }

  const draft = guessFromEmail({
    from: email.from,
    subject: email.subject,
    text: words.join("\n"),
    receivedOn: isoTime(email.receivedAt).slice(0, 10),
  });
  // Newsletters and address confirmations have neither a file nor an amount.
  const isReceipt = fileIds.length > 0 || draft.total !== undefined;
  if (isReceipt && fileIds.length === 0) {
    // Plenty of receipts are just the email itself, so keep that as the receipt.
    const saved = yield* storeFile({
      bytes: new TextEncoder().encode(html || text),
      name: `${email.subject || "email"}.${html ? "html" : "txt"}`,
      claimedType: html ? "text/html" : "text/plain",
      source: "email",
    });
    fileIds.push(saved.fileId);
  }
  yield* act((ctx) =>
    ctx.runMutation(internal.emails.finish, {
      id: email._id,
      attempt: email.attempt,
      text,
      fileIds,
      expense: isReceipt ? { ...draft, fileIds } : undefined,
      detail: skipped.length > 0 ? `Not saved: ${skipped.join("; ")}` : undefined,
    }),
  );
});

export const processEmail = privateAction({
  args: { id: v.id("emails"), attempt: v.number() },
  handler: function* ({ id, attempt }): Steps<void, Act> {
    const email: Doc<"emails"> | null = yield* act((ctx) => ctx.runQuery(internal.emails.load, { id }));
    if (!email?.rawStorageId || email.status !== "processing" || email.attempt !== attempt) return;
    yield* fileEmail(email, email.rawStorageId).pipe(
      Effect.catchCause((cause) => act((ctx) => ctx.runMutation(internal.emails.failed, { id, attempt, error: describeCause(cause) }))),
    );
  },
});
