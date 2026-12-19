import { isProductionDate } from "./production-report-dates";

export type HarvestDateValue = Date | string;

function validDate(value: Date): string {
  if (!Number.isFinite(value.getTime())) throw new Error("Invalid harvest date/time.");
  const iso = value.toISOString();
  if (!isProductionDate(iso.slice(0, 10))) throw new Error("Invalid harvest date/time.");
  return iso;
}

/** A harvest date is a recorded calendar label, never a browser-local instant. */
export function harvestDateKey(value: HarvestDateValue): string {
  const text = value instanceof Date ? validDate(value) : value;
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(text)) {
    throw new Error("Invalid harvest date.");
  }
  const key = text.slice(0, 10);
  if (!isProductionDate(key)) throw new Error("Invalid harvest date.");
  // Timestamp-shaped legacy calendar labels must also be structurally valid.
  if (text.length > 10) harvestTimeSql(text);
  return key;
}

/**
 * SQL string-mode timestamps and datetime-local inputs carry recorded clock labels.
 * Do not feed them through new Date(), which changes them with the host timezone.
 * Date/explicit-offset API callers retain the existing UTC serialization behavior.
 * This does not infer or repair the provenance of any historical SQL string.
 */
export function harvestTimeSql(value: HarvestDateValue): string {
  if (value instanceof Date) return validDate(value).slice(0, 19).replace("T", " ");
  if (typeof value !== "string") throw new Error("Invalid harvest time.");
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!match || !isProductionDate(match[1])) throw new Error("Invalid harvest time.");
  const [, key, hh, mm, seconds, fraction, offset] = match;
  const ss = seconds ?? "00";
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) throw new Error("Invalid harvest time.");
  if (offset) {
    if (offset !== "Z" && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4, 6)) > 59)) {
      throw new Error("Invalid harvest timezone offset.");
    }
    const instant = new Date(`${key}T${hh}:${mm}:${ss}${fraction ? `.${fraction}` : ""}${offset}`);
    return validDate(instant).slice(0, 19).replace("T", " ");
  }
  return `${key} ${hh}:${mm}:${ss}`;
}

export function harvestDateSql(value: HarvestDateValue): string {
  return `${harvestDateKey(value)} 00:00:00`;
}

export function harvestTimeInput(value: HarvestDateValue): string {
  return harvestTimeSql(value).replace(" ", "T");
}

export function formatHarvestDate(value: HarvestDateValue): string {
  try {
    const key = harvestDateKey(value);
    return `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
  } catch {
    return "Invalid date";
  }
}

/** Defaults only; never used as a fallback for a malformed/missing saved value. */
export function harvestNow(timezone: string, now = new Date()): { harvestDate: string; harvestStartTime: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value;
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const time = `${date}T${get("hour")}:${get("minute")}:${get("second")}`;
  return { harvestDate: harvestDateKey(date), harvestStartTime: harvestTimeInput(time) };
}

export const HARVEST_TEMPORAL_FIELDS = [
  "harvestDate", "harvestStartTime", "feedWithdrawalStartTime", "transportDepartTime", "transportArrivalTime",
] as const;

/** Keep untouched date/time columns out of an unrelated edit's write set. */
export function omitUnchangedHarvestTimes<T extends Record<string, unknown>>(
  data: T,
  original: Record<string, unknown>,
): T {
  const result = { ...data };
  for (const field of HARVEST_TEMPORAL_FIELDS) {
    const value = result[field];
    if (value === undefined || value === null || value === "") continue;
    const old = original[field];
    if (old === undefined || old === null || old === "") continue;
    const normalize = field === "harvestDate" ? harvestDateKey : harvestTimeSql;
    if (normalize(value as HarvestDateValue) === normalize(old as HarvestDateValue)) delete result[field];
  }
  return result;
}
