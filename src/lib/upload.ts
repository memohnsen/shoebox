import * as DocumentPicker from "expo-document-picker";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import type { Id } from "../../convex/_generated/dataModel";
import { attempt, Problem, problem } from "./effect";
import { SITE_URL } from "./session";

type Picked = { uri: string; name: string; type: string };
export type Source = "camera" | "photos" | "files";

const pickFiles = Effect.map(
  attempt(() => DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"], multiple: true })),
  (result): Picked[] => (result.canceled ? [] : result.assets.map((a) => ({ uri: a.uri, name: a.name, type: a.mimeType ?? "" }))),
);

// Quality below 1 also turns HEIC photos into JPEG, which more tools can read.
const PHOTO: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.7 };

const photos = (result: ImagePicker.ImagePickerResult): Picked[] =>
  result.canceled
    ? []
    : result.assets.map((a, i) => ({ uri: a.uri, name: a.fileName ?? `receipt-${i + 1}.jpg`, type: a.mimeType ?? "image/jpeg" }));

const takePhoto = Effect.gen(function* () {
  const permission = yield* attempt(() => ImagePicker.requestCameraPermissionsAsync());
  if (!permission.granted) return yield* problem("Turn on camera access for Shoebox in the Settings app.");
  return photos(yield* attempt(() => ImagePicker.launchCameraAsync(PHOTO)));
});

const pickPhotos = Effect.map(
  attempt(() => ImagePicker.launchImageLibraryAsync({ ...PHOTO, allowsMultipleSelection: true })),
  photos,
);

export const pickReceipts = (source: Source): Effect.Effect<Picked[], Problem> =>
  ({ camera: takePhoto, photos: pickPhotos, files: pickFiles })[source];

const Answer = Schema.Union([Schema.Struct({ fileId: Schema.String }), Schema.Struct({ error: Schema.String })]);
const NO_ANSWER = new Problem({ message: "The upload did not go through. Check your connection and try again." });

/** Sending the same file twice stores it once, so a dropped connection is safe to try again. */
export const uploadReceipt = (file: Picked, token: string) =>
  Effect.gen(function* () {
    const body = yield* attempt(() => new File(file.uri).bytes());
    const answer = yield* Effect.tryPromise({
      try: (signal) =>
        fetch(`${SITE_URL}/upload?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream" },
          body,
          signal,
        }).then((response) => response.json()),
      catch: () => NO_ANSWER,
    }).pipe(
      Effect.timeoutOrElse({ duration: "60 seconds", orElse: () => Effect.fail(NO_ANSWER) }),
      Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2 }),
      Effect.flatMap(Schema.decodeUnknownEffect(Answer)),
      Effect.mapError((error) => (error._tag === "Problem" ? error : NO_ANSWER)),
    );
    return "error" in answer ? yield* problem(answer.error) : (answer.fileId as Id<"files">);
  });
