import { describe, expect, it, vi } from "vitest";
import {
  HARVEST_TEMPORAL_FIELDS,
  formatHarvestDate,
  harvestDateKey,
  harvestDateSql,
  harvestNow,
  harvestTimeInput,
  harvestTimeSql,
  omitUnchangedHarvestTimes,
  type HarvestDateValue,
} from "@shared/harvest-dates";
import { isProductionDate, productionToday } from "@shared/production-report-dates";

// No server/database imports, environment-file reads, or host-TZ changes. The
// parent runner can execute this same suite in separate host-TZ processes.
describe("harvest date/time labels", () => {
  it.each([
    "2026-12-13",
    "2026-12-13 00:00:00",
    "2026-12-13T00:00:00",
    "2026-12-13T00:30:00+02:00",
    "2026-12-13T23:30:00-05:00",
    "2026-12-13T00:00:00.000Z",
  ])("keeps the recorded 13 December date prefix: %s", value => {
    expect(harvestDateKey(value)).toBe("2026-12-13");
    expect(harvestDateSql(value)).toBe("2026-12-13 00:00:00");
    expect(formatHarvestDate(value)).toBe("13/12/2026");
  });

  it.each([
    ["2026-12-13 06:00:00", "2026-12-13 06:00:00"],
    ["2026-12-13T06:00", "2026-12-13 06:00:00"],
    ["2026-12-13T00:30", "2026-12-13 00:30:00"],
    ["2026-12-13 00:00:00", "2026-12-13 00:00:00"],
    ["2026-12-13T06:07:43", "2026-12-13 06:07:43"],
    ["2026-12-13T23:59:59.987", "2026-12-13 23:59:59"],
    ["2026-12-13 06:07:43.1", "2026-12-13 06:07:43"],
    ["2026-12-13T06:07:43.12", "2026-12-13 06:07:43"],
  ])("preserves recorded clocks without an implicit UTC/local conversion: %s", (value, sql) => {
    expect(harvestTimeSql(value)).toBe(sql);
    expect(harvestTimeInput(value)).toBe(sql.replace(" ", "T"));
  });

  it("survives repeated SQL/form/save cycles without shifting date, clock, or seconds", () => {
    let date = "2026-12-13 00:00:00";
    let start = "2026-12-13 06:00:37";
    let early = "2026-12-13 00:30:19";
    for (let cycle = 0; cycle < 8; cycle += 1) {
      date = harvestDateSql(harvestDateKey(date));
      start = harvestTimeSql(harvestTimeInput(start));
      early = harvestTimeSql(harvestTimeInput(early));
      expect(date).toBe("2026-12-13 00:00:00");
      expect(start).toBe("2026-12-13 06:00:37");
      expect(early).toBe("2026-12-13 00:30:19");
      expect(formatHarvestDate(date)).toBe("13/12/2026");
    }
  });

  it.each(["2026-12-13 04:00:00", "2026-12-12 22:30:00"])(
    "does not guess provenance or automatically add two hours to historical SQL: %s",
    sql => {
      expect(harvestTimeSql(sql)).toBe(sql);
      expect(harvestTimeSql(harvestTimeInput(sql))).toBe(sql);
      expect(harvestDateKey(sql)).toBe(sql.slice(0, 10));
    },
  );

  it.each(["2024-02-29", "2000-02-29", "2026-12-31"])("accepts a valid calendar date: %s", key => {
    expect(isProductionDate(key)).toBe(true);
    expect(harvestDateKey(key)).toBe(key);
    expect(harvestDateSql(key)).toBe(`${key} 00:00:00`);
    expect(harvestTimeSql(`${key}T00:30:19`)).toBe(`${key} 00:30:19`);
  });
});

describe("explicit instants retain UTC serialization compatibility", () => {
  it.each([
    ["2026-12-13T06:07:43Z", "2026-12-13 06:07:43"],
    ["2026-12-13T06:07:43.987Z", "2026-12-13 06:07:43"],
    ["2026-12-13T06:07:43+00:00", "2026-12-13 06:07:43"],
    ["2026-12-13T06:07:43+02:00", "2026-12-13 04:07:43"],
    ["2026-12-13T00:30:19+02:00", "2026-12-12 22:30:19"],
    ["2026-12-13T23:30:19-05:00", "2026-12-14 04:30:19"],
    ["2026-12-13T06:07:43-03:30", "2026-12-13 09:37:43"],
    ["2026-12-13 06:07:43+02:00", "2026-12-13 04:07:43"],
  ])("serializes offset-bearing datetime %s to UTC", (value, sql) => {
    expect(harvestTimeSql(value)).toBe(sql);
    expect(harvestTimeInput(value)).toBe(sql.replace(" ", "T"));
    expect(harvestTimeSql(harvestTimeInput(value))).toBe(sql);
    // Date labels intentionally use the textual date, not the UTC instant date.
    expect(harvestDateKey(value)).toBe("2026-12-13");
    expect(harvestDateSql(value)).toBe("2026-12-13 00:00:00");
  });

  it("uses a Date's UTC date and clock without mutating the original Date", () => {
    const original = new Date("2026-12-13T00:30:19.987+02:00");
    const epoch = original.getTime();
    expect(harvestDateKey(original)).toBe("2026-12-12");
    expect(harvestDateSql(original)).toBe("2026-12-12 00:00:00");
    expect(formatHarvestDate(original)).toBe("12/12/2026");
    expect(harvestTimeSql(original)).toBe("2026-12-12 22:30:19");
    expect(harvestTimeInput(original)).toBe("2026-12-12T22:30:19");
    expect(original.getTime()).toBe(epoch);
    expect(original.toISOString()).toBe("2026-12-12T22:30:19.987Z");
  });
});

describe("invalid saved values are rejected rather than normalized or replaced with now", () => {
  it.each([
    "", "not a date", "2026-2-13", "2026-12-3", "13/12/2026",
    "2026-02-29", "1900-02-29", "2100-02-29", "2024-02-30",
    "2026-04-31", "2026-00-13", "2026-13-13", "2026-12-00", "2026-12-32",
    "0000-12-13", "0999-12-13", "10000-12-13",
    " 2026-12-13", "2026-12-13 ", "2026-12-13junk", "2026-12-13Z",
  ])("rejects malformed calendar labels: %s", value => {
    expect(isProductionDate(value)).toBe(false);
    expect(() => harvestDateKey(value)).toThrow();
    expect(() => harvestDateSql(value)).toThrow();
    expect(formatHarvestDate(value)).toBe("Invalid date");
    expect(() => harvestTimeSql(value)).toThrow();
    expect(() => harvestTimeInput(value)).toThrow();
  });

  it.each([
    "2026-02-29T06:00:00", "2026-04-31 06:00:00", "2026-12-13T24:00:00",
    "2026-12-13T06:60:00", "2026-12-13T06:00:60", "2026-12-13T6:00:00",
    "2026-12-13T06:0:00", "2026-12-13T06:00:0", "2026-12-13T-1:00:00",
    "2026-12-13T06:00.123", "2026-12-13T06:00:00.", "2026-12-13T06:00:00.1234",
    "2026-12-13T06:00:00junk", "2026-12-13T06:00:00Zjunk", "2026-12-13T06:00:00Z ",
    "2026-12-13T06:00:00z", "2026-12-13T06:00:00 SAST", "2026-12-13T06:00:00+24:00",
    "2026-12-13T06:00:00-24:00", "2026-12-13T06:00:00+02:60",
    "2026-12-13T06:00:00-02:60", "2026-12-13T06:00:00+2:00",
    "2026-12-13T06:00:00+0200", "2026-12-13T06:00:00+02", "2026-12-13T06:00:00+02:00Z",
  ])("rejects malformed timestamp calendars, clocks, suffixes, and offsets: %s", value => {
    expect(() => harvestTimeSql(value)).toThrow();
    expect(() => harvestTimeInput(value)).toThrow();
    expect(() => harvestDateKey(value)).toThrow();
    expect(() => harvestDateSql(value)).toThrow();
    expect(formatHarvestDate(value)).toBe("Invalid date");
  });

  it("requires a clock for time fields rather than treating a date as midnight", () => {
    expect(() => harvestTimeSql("2026-12-13")).toThrow();
    expect(() => harvestTimeInput("2026-12-13")).toThrow();
  });

  it.each([
    undefined, null, 0, {}, new Date(Number.NaN),
    new Date("0099-12-13T06:00:00Z"), new Date("+010000-12-13T06:00:00Z"),
  ])("rejects an invalid runtime value or unsupported Date year: %s", value => {
    const invalid = value as HarvestDateValue;
    expect(() => harvestDateKey(invalid)).toThrow();
    expect(() => harvestDateSql(invalid)).toThrow();
    expect(() => harvestTimeSql(invalid)).toThrow();
    expect(() => harvestTimeInput(invalid)).toThrow();
    expect(formatHarvestDate(invalid)).toBe("Invalid date");
  });
});

describe("new-record defaults use the company timezone, not the host timezone", () => {
  it.each([
    ["Africa/Johannesburg", "2026-12-12T21:59:59Z", "2026-12-12", "23:59:59"],
    ["Africa/Johannesburg", "2026-12-12T22:00:00Z", "2026-12-13", "00:00:00"],
    ["Africa/Johannesburg", "2026-12-12T22:30:19Z", "2026-12-13", "00:30:19"],
    ["Africa/Johannesburg", "2026-12-13T04:00:37Z", "2026-12-13", "06:00:37"],
    ["America/New_York", "2026-12-13T04:30:19Z", "2026-12-12", "23:30:19"],
    ["America/New_York", "2026-12-13T05:00:00Z", "2026-12-13", "00:00:00"],
    ["America/New_York", "2026-07-13T04:30:19Z", "2026-07-13", "00:30:19"],
    ["UTC", "2026-12-12T22:30:19Z", "2026-12-12", "22:30:19"],
  ])("uses %s for instant %s", (timezone, instant, date, clock) => {
    const now = new Date(instant);
    expect(harvestNow(timezone, now)).toEqual({
      harvestDate: date,
      harvestStartTime: `${date}T${clock}`,
    });
    expect(productionToday(timezone, now)).toBe(date);
    expect(now.toISOString()).toBe(instant.replace("Z", ".000Z"));
  });

  it("uses the current instant only when creating defaults", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-12T22:30:19Z"));
      expect(harvestNow("Africa/Johannesburg")).toEqual({
        harvestDate: "2026-12-13",
        harvestStartTime: "2026-12-13T00:30:19",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not silently fall back for an invalid company timezone or instant", () => {
    expect(() => harvestNow("Not/AZone", new Date("2026-12-13T00:00:00Z"))).toThrow();
    expect(() => harvestNow("Africa/Johannesburg", new Date(Number.NaN))).toThrow();
  });
});

describe("unchanged temporal fields stay out of unrelated edit payloads", () => {
  const original = Object.freeze({
    harvestDate: "2026-12-13 00:00:00",
    harvestStartTime: "2026-12-13 06:00:37",
    feedWithdrawalStartTime: "2026-12-12 18:45:12",
    transportDepartTime: "2026-12-13 07:01:03",
    transportArrivalTime: "2026-12-13 08:20:04",
  });
  const form = Object.freeze({
    harvestDate: "2026-12-13",
    harvestStartTime: "2026-12-13T06:00:37",
    feedWithdrawalStartTime: "2026-12-12T18:45:12",
    transportDepartTime: "2026-12-13T07:01:03",
    transportArrivalTime: "2026-12-13T08:20:04",
    notes: "unrelated edit",
    birdCount: 125,
  });

  it("omits all five equivalent temporal values without mutating either source", () => {
    const originalSnapshot = { ...original };
    const formSnapshot = { ...form };
    const result = omitUnchangedHarvestTimes(form, original);
    expect(result).toEqual({ notes: "unrelated edit", birdCount: 125 });
    expect(HARVEST_TEMPORAL_FIELDS).toEqual([
      "harvestDate", "harvestStartTime", "feedWithdrawalStartTime", "transportDepartTime", "transportArrivalTime",
    ]);
    for (const field of HARVEST_TEMPORAL_FIELDS) expect(result).not.toHaveProperty(field);
    expect(result).not.toBe(form);
    expect(original).toEqual(originalSnapshot);
    expect(form).toEqual(formSnapshot);
  });

  it.each(HARVEST_TEMPORAL_FIELDS)("retains only the changed temporal field: %s", field => {
    const changed = field === "harvestDate" ? "2026-12-14" : "2026-12-13T09:10:11";
    const data = Object.freeze({ ...form, [field]: changed });
    expect(omitUnchangedHarvestTimes(data, original)).toEqual({
      notes: "unrelated edit", birdCount: 125, [field]: changed,
    });
    expect(data[field]).toBe(changed);
    expect(original[field]).not.toBe(changed);
  });

  it("does not manufacture missing optional fields", () => {
    const data = Object.freeze({ harvestDate: form.harvestDate, harvestStartTime: form.harvestStartTime, notes: "edit" });
    const saved = Object.freeze({ harvestDate: original.harvestDate, harvestStartTime: original.harvestStartTime });
    expect(omitUnchangedHarvestTimes(data, saved)).toEqual({ notes: "edit" });
    expect(omitUnchangedHarvestTimes({ notes: "edit" }, original)).toEqual({ notes: "edit" });
  });

  it.each([undefined, null, ""])("preserves an explicit optional clear/empty value: %s", value => {
    const data = Object.freeze({ feedWithdrawalStartTime: value });
    const result = omitUnchangedHarvestTimes(data, original);
    expect(result).toEqual({ feedWithdrawalStartTime: value });
    expect(result).toHaveProperty("feedWithdrawalStartTime");
    expect(data).toEqual({ feedWithdrawalStartTime: value });
  });

  it.each([undefined, null, ""])("retains a newly supplied optional time when the old value is missing: %s", value => {
    const data = Object.freeze({ transportArrivalTime: form.transportArrivalTime });
    const saved = Object.freeze({ transportArrivalTime: value });
    expect(omitUnchangedHarvestTimes(data, saved)).toEqual(data);
    expect(saved).toEqual({ transportArrivalTime: value });
    expect(omitUnchangedHarvestTimes(data, {})).toEqual(data);
  });

  it("compares explicit instants in UTC but date labels by their recorded prefix", () => {
    const date = new Date("2026-12-13T04:00:37Z");
    const data = Object.freeze({
      harvestDate: "2026-12-13T00:30:00+02:00",
      harvestStartTime: "2026-12-13T06:00:37+02:00",
      transportDepartTime: date,
    });
    const saved = Object.freeze({
      harvestDate: "2026-12-13 00:00:00",
      harvestStartTime: "2026-12-13 04:00:37",
      transportDepartTime: "2026-12-13 04:00:37",
    });
    expect(omitUnchangedHarvestTimes(data, saved)).toEqual({});
    expect(date.toISOString()).toBe("2026-12-13T04:00:37.000Z");
  });

  it.each(HARVEST_TEMPORAL_FIELDS)("surfaces malformed saved/submitted values for %s instead of guessing", field => {
    expect(() => omitUnchangedHarvestTimes({ [field]: "malformed" }, original)).toThrow();
    expect(() => omitUnchangedHarvestTimes({ [field]: form[field] }, { [field]: "malformed" })).toThrow();
  });
});
