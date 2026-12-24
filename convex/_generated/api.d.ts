/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as categories from "../categories.js";
import type * as crons from "../crons.js";
import type * as emails from "../emails.js";
import type * as expenses from "../expenses.js";
import type * as files from "../files.js";
import type * as http from "../http.js";
import type * as lib_crypto from "../lib/crypto.js";
import type * as lib_dates from "../lib/dates.js";
import type * as lib_fileType from "../lib/fileType.js";
import type * as lib_guess from "../lib/guess.js";
import type * as lib_irs from "../lib/irs.js";
import type * as lib_maps from "../lib/maps.js";
import type * as lib_money from "../lib/money.js";
import type * as lib_run from "../lib/run.js";
import type * as maintenance from "../maintenance.js";
import type * as mcp from "../mcp.js";
import type * as oauth from "../oauth.js";
import type * as places from "../places.js";
import type * as rates from "../rates.js";
import type * as reader from "../reader.js";
import type * as reports from "../reports.js";
import type * as tools from "../tools.js";
import type * as trips from "../trips.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  categories: typeof categories;
  crons: typeof crons;
  emails: typeof emails;
  expenses: typeof expenses;
  files: typeof files;
  http: typeof http;
  "lib/crypto": typeof lib_crypto;
  "lib/dates": typeof lib_dates;
  "lib/fileType": typeof lib_fileType;
  "lib/guess": typeof lib_guess;
  "lib/irs": typeof lib_irs;
  "lib/maps": typeof lib_maps;
  "lib/money": typeof lib_money;
  "lib/run": typeof lib_run;
  maintenance: typeof maintenance;
  mcp: typeof mcp;
  oauth: typeof oauth;
  places: typeof places;
  rates: typeof rates;
  reader: typeof reader;
  reports: typeof reports;
  tools: typeof tools;
  trips: typeof trips;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
