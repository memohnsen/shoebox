import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const expenseStatus = v.union(v.literal("needs_review"), v.literal("ready"));
export const source = v.union(v.literal("mcp"), v.literal("app"), v.literal("email"));
export const emailStatus = v.union(v.literal("processing"), v.literal("filed"), v.literal("no_receipt"), v.literal("failed"));
export const point = v.object({ address: v.string(), lat: v.number(), lng: v.number() });
export const milesSource = v.union(v.literal("route"), v.literal("manual"));
export const tripKind = v.union(v.literal("business"), v.literal("medical"), v.literal("charity"));

export const stop = v.object({
  label: v.optional(v.string()),
  address: v.string(),
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
});

export default defineSchema({
  files: defineTable({
    storageId: v.id("_storage"),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
    sha256: v.string(),
    source,
  })
    .index("by_sha256", ["sha256"])
    .index("by_storageId", ["storageId"]),

  // CSV files behind a share link. They are deleted when the link runs out.
  exports: defineTable({
    storageId: v.id("_storage"),
    expiresAt: v.number(),
  })
    .index("by_storageId", ["storageId"])
    .index("by_expiresAt", ["expiresAt"]),

  categories: defineTable({
    name: v.string(),
    scheduleCLine: v.optional(v.string()),
    // Share of the expense counted as deductible, 0 to 100. Meals are 50.
    deductiblePercent: v.number(),
    archived: v.boolean(),
  }).index("by_name", ["name"]),

  expenses: defineTable({
    merchant: v.string(),
    date: v.string(), // YYYY-MM-DD
    // US cents. Missing while a receipt has been filed but its total is not known yet.
    totalCents: v.optional(v.number()),
    taxCents: v.optional(v.number()),
    tipCents: v.optional(v.number()),
    originalCurrency: v.optional(v.string()),
    originalTotalCents: v.optional(v.number()),
    categoryId: v.optional(v.id("categories")),
    paymentMethod: v.optional(v.string()),
    notes: v.optional(v.string()),
    tags: v.array(v.string()),
    fileIds: v.array(v.id("files")),
    status: expenseStatus,
    reviewReason: v.optional(v.string()),
    source,
    emailId: v.optional(v.id("emails")),
    deletedAt: v.optional(v.number()),
  })
    .index("by_date", ["date"])
    .index("by_category", ["categoryId"])
    .index("by_email", ["emailId"])
    .index("by_deletedAt", ["deletedAt"]),

  places: defineTable({
    name: v.string(),
    address: v.string(),
    lat: v.number(),
    lng: v.number(),
  }).index("by_name", ["name"]),

  trips: defineTable({
    date: v.string(),
    purpose: v.string(),
    kind: tripKind,
    stops: v.array(stop),
    roundTrip: v.boolean(),
    miles: v.number(),
    milesSource,
    vehicle: v.optional(v.string()),
    notes: v.optional(v.string()),
    source,
    deletedAt: v.optional(v.number()),
  })
    .index("by_date", ["date"])
    .index("by_deletedAt", ["deletedAt"]),

  // One row per period the IRS lists. Rates are cents per mile, e.g. 72.5.
  mileageRates: defineTable({
    start: v.string(),
    end: v.string(),
    business: v.number(),
    medical: v.number(),
    charity: v.number(),
    irsNotice: v.string(),
  }).index("by_start", ["start"]),

  rateChecks: defineTable({
    checkedAt: v.number(),
    lastSuccessAt: v.optional(v.number()),
    error: v.optional(v.string()),
  }),

  emails: defineTable({
    messageId: v.string(),
    // The original message, kept until it has been filed.
    rawStorageId: v.optional(v.id("_storage")),
    from: v.string(),
    subject: v.string(),
    receivedAt: v.number(),
    text: v.optional(v.string()),
    status: emailStatus,
    detail: v.optional(v.string()),
    fileIds: v.array(v.id("files")),
    // Which try this is, and when it began: a try that dies silently is started again.
    attempt: v.number(),
    startedAt: v.number(),
  })
    .index("by_messageId", ["messageId"])
    .index("by_rawStorageId", ["rawStorageId"])
    .index("by_status", ["status", "receivedAt"])
    .index("by_receivedAt", ["receivedAt"]),

  // Only SHA-256 hashes of secrets are stored.
  tokens: defineTable({
    hash: v.string(),
    name: v.string(),
    kind: v.union(v.literal("app"), v.literal("mcp"), v.literal("oauth"), v.literal("refresh")),
    clientId: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_hash", ["hash"])
    .index("by_clientId", ["clientId"]),

  signInAttempts: defineTable({ failures: v.number(), windowStart: v.number() }),

  uploadTickets: defineTable({
    hash: v.string(),
    expiresAt: v.number(),
    remaining: v.number(),
  }).index("by_hash", ["hash"]),

  oauthClients: defineTable({
    clientId: v.string(),
    name: v.string(),
    redirectUris: v.array(v.string()),
  }).index("by_clientId", ["clientId"]),

  oauthCodes: defineTable({
    hash: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    expiresAt: v.number(),
  }).index("by_hash", ["hash"]),
});
