import { Effect } from "effect";

const encoder = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(parts.join(""));
}

export const randomSecret = (prefix: string) =>
  Effect.sync(() => prefix + toBase64Url(crypto.getRandomValues(new Uint8Array(32))));

export const sha256 = (value: string | Uint8Array<ArrayBuffer>) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", typeof value === "string" ? encoder.encode(value) : value)).pipe(
    Effect.map((digest) => new Uint8Array(digest)),
  );

export const sha256Hex = (value: string | Uint8Array<ArrayBuffer>) =>
  Effect.map(sha256(value), (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(""));

/** Compares without leaking where the values differ. */
export const secretsMatch = (a: string, b: string) =>
  Effect.map(Effect.all([sha256(a), sha256(b)]), ([x, y]) => x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0);
