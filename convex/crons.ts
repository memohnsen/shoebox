import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// The IRS announces new rates in December, and sometimes changes them mid-year.
crons.daily("check IRS mileage rates", { hourUTC: 15, minuteUTC: 0 }, internal.rates.checkDaily, {});
crons.daily("empty trash and expired logins", { hourUTC: 9, minuteUTC: 0 }, internal.maintenance.sweep, {});
crons.interval("resume emails that stopped partway", { minutes: 30 }, internal.emails.resumeStuck, {});
export default crons;
