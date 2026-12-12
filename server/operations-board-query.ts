import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { z } from "zod";
import { flocks, houses, flockDailyRecords } from "../drizzle/schema";

export const operationsBoardInputSchema = z.object({
  includeClosed: z.boolean().optional(),
  houseId: z.number().int().positive().optional(),
}).strict().default({});
export type OperationsBoardInput = z.output<typeof operationsBoardInputSchema>;
type BoardDatabase = Pick<MySql2Database<any>, "select">;
type SettingsLoader = () => Promise<{ timezone?: string | null } | null | undefined>;

/** The caller supplies both DB and settings reader. This module never connects,
 * writes counts, derives phases, or alters the raw recorded feed metadata. */
export async function getOperationsBoard(
  database: BoardDatabase,
  input: OperationsBoardInput,
  loadSettings: SettingsLoader,
  now: () => Date = () => new Date(),
) {
  const statuses: Array<typeof flocks.$inferSelect["status"]> = input.includeClosed
    ? ["planned", "active", "harvesting", "completed", "cancelled"]
    : ["planned", "active", "harvesting"];
  const condition = and(
    inArray(flocks.status, statuses),
    input.houseId === undefined ? undefined : eq(flocks.houseId, input.houseId),
  );
  const [selectedFlocks, allHouses, settings] = await Promise.all([
    database.select().from(flocks).where(condition).orderBy(asc(flocks.houseId), asc(flocks.id)),
    // Return the house list once so the UI can change its filter, even if empty.
    database.select().from(houses).orderBy(asc(houses.id)),
    loadSettings(),
  ]);
  // The existing full-settings helper distinguishes absent settings from failure.
  // Never replace an explicitly configured UTC (or another valid zone).
  const timezone = settings == null ? "Africa/Johannesburg" : settings.timezone?.trim();
  if (!timezone) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Company timezone is not configured." });
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format(new Date(0));
  } catch {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Company timezone is invalid." });
  }
  const ids = selectedFlocks.map(flock => flock.id);
  // No empty IN predicate and, importantly, no all-records fallback.
  const records: Array<typeof flockDailyRecords.$inferSelect> = ids.length === 0 ? [] : await database
    .select().from(flockDailyRecords).where(inArray(flockDailyRecords.flockId, ids))
    .orderBy(asc(flockDailyRecords.recordDate), asc(flockDailyRecords.id));
  return { flocks: selectedFlocks, houses: allHouses, records, timezone, refreshedAt: now().toISOString() };
}
