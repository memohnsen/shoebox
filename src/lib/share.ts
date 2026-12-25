import * as Effect from "effect/Effect";
import { File, Paths } from "expo-file-system";
import { Share } from "react-native";
import { attempt } from "./effect";

/** Shares the file itself under a readable name. The link behind it would open for anyone who has it. */
export const shareFile = (url: string, name: string) =>
  attempt(() => File.downloadFileAsync(url, new File(Paths.cache, name), { idempotent: true })).pipe(
    Effect.flatMap((file) => attempt(() => Share.share({ url: file.uri }))),
  );
