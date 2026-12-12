import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { flocks, houses, flockDailyRecords } from "../drizzle/schema";
import { createFlockTestSource } from "./flock-mutation-test-source";
import { createDailyTestSource } from "./daily-record-test-source";
import { flockCreateSchema, flockUpdateSchema } from "./flock-mutations";
import { createDailyRecordMutation, updateDailyRecordMutation } from "./daily-record-mutations";
import { getOperationsBoard, operationsBoardInputSchema } from "./operations-board-query";

// Actual appRouter + db.ts + real query/mutations. Only the external driver,
// credentials/media, and unrelated financial-policy adapter are mocked. No pool,
// network, live records, or substituted implementation of the layer under test.
const driver = vi.hoisted(() => ({ source: null as any, drizzle: vi.fn(), allowed: true }));
vi.mock("mysql2/promise", () => ({ createPool: () => { throw new Error("Native DB forbidden"); }, createConnection: () => { throw new Error("Native DB forbidden"); } }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: (...args: unknown[]) => {
  driver.drizzle(...args);
  return {
    select: (...args: any[]) => driver.source.select(...args),
    insert: (...args: any[]) => driver.source.insert(...args),
    transaction: (...args: any[]) => driver.source.transaction(...args),
    query: { companySettings: { findFirst: () => driver.source.settings() } },
  };
} }));
vi.mock("./business-permission-service", () => ({
  canReadFinancialData: async () => driver.allowed,
  getBusinessStoredActor: async (id: number) => ({ id, role: "farm_manager", isActive: 1 }),
  authorizeBusinessAction: async () => undefined,
  getBusinessPermissionService: () => ({ authorize: async () => undefined }),
  businessPermissionServiceErrorCode: () => undefined,
}));
vi.mock("./supplier-permission-service", () => ({ authorizeSupplierAction: async () => undefined, getSupplierPermissionService: () => ({ authorize: async () => undefined }) }));
vi.mock("./_core/env", () => ({ ENV: {} }));
vi.mock("./_core/jwt", () => ({ generateJWT: vi.fn(), verifyJWT: vi.fn() }));
vi.mock("./_core/sdk", () => ({ sdk: {} }));
vi.mock("./_core/email", () => ({ sendPasswordResetEmail: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn() }));
import { appRouter } from "./routers";
import * as db from "./db";

const dialect = new MySqlDialect();
const timestamp = "2026-12-12 00:00:00";
function caller(user: any = { id: 9001, role: "farm_manager", isActive: 1 }) {
  return appRouter.createCaller({ user, req: { headers: {} }, res: {} } as any);
}
function flockInput(extra: any = {}) {
  return { flockNumber: "Board-test", houseId: 2, placementDate: new Date("2026-12-01T00:00:00Z"), initialCount: 100, vaccinationProtocol: "none" as const, ...extra };
}
function dailyInput(extra: any = {}) { return { flockId: 42, recordDate: new Date("2026-12-12T00:00:00Z"), dayNumber: 11, ...extra }; }
function dailyRow(extra: any = {}) {
  return { id: 1, flockId: 42, mortality: 7, culls: 2, cullReason: "injury", feedConsumed: "12.50", feedType: "starter", feedSources: ["bags", "silo_b"], feedMeasurement: "estimated", notes: "legacy", recordDate: timestamp, dayNumber: 11, ...extra };
}
function flockFixture() {
  return createFlockTestSource({
    flocks: [{ id: 1, flockNumber: "Board-test", houseId: 2, placementDate: "2026-12-01 00:00:00", initialCount: 100, currentCount: 63, status: "harvesting", feedingMethod: "mixed", notes: "legacy", starterAllocationKgPerBird: "0.900", growerAllocationKgPerBird: "1.750", finisherAllocationKgPerBird: "0.350" }],
    reminders: [{ id: 10, flockId: 1, templateId: null, title: "Custom", status: "pending", dueDate: timestamp }],
    flock_vaccination_schedules: [], flock_stress_pack_schedules: [], user_activity_logs: [],
  });
}
function dailyFixture(rows = [dailyRow()]) {
  const source = createDailyTestSource(rows);
  driver.source = source;
  return source;
}
function boardFixture() {
  const tables: Record<string, any[]> = {
    flocks: ["planned", "active", "harvesting", "completed", "cancelled"].map((status, index) => ({ id: index + 1, houseId: index % 2 + 1, flockNumber: `F-${index + 1}`, status, currentCount: 72, initialCount: 100, feedingMethod: index === 1 ? "silos" : null, starterAllocationKgPerBird: "0.123" })),
    houses: [{ id: 2, name: "House B" }, { id: 1, name: "House A" }],
    flock_daily_records: [
      { ...dailyRow(), id: 4, flockId: 2, recordDate: "2026-12-03 00:00:00", feedSources: ["silo_a", "silo_b"] },
      { ...dailyRow(), id: 3, flockId: 1, recordDate: "2026-12-02 00:00:00", feedMeasurement: null },
      { ...dailyRow(), id: 2, flockId: 3, recordDate: "2026-12-02 00:00:00", feedMeasurement: "unmeasured" },
      { ...dailyRow(), id: 1, flockId: 4, recordDate: "2026-12-01 00:00:00" },
      { ...dailyRow(), id: 5, flockId: 5, recordDate: "2026-12-04 00:00:00" },
      { ...dailyRow(), id: 6, flockId: 999, recordDate: "2026-12-05 00:00:00" },
    ],
  };
  const reads: Array<{ table: string; condition?: ReturnType<typeof dialect.sqlToQuery>; order: string[] }> = [];
  const source = {
    tables, reads, configured: { timezone: "Africa/Johannesburg", bankName: "must-not-leak" } as { timezone?: string | null } | null,
    failure: undefined as string | undefined,
    settings: vi.fn(async () => {
      if (source.failure === "settings") throw new Error("Synthetic settings failure");
      return source.configured;
    }),
    select() {
      let table: any, expression: SQL | undefined, order: any[] = [];
      const chain = {
        from(value: any) { table = value; return chain; },
        where(value: SQL) { expression = value; return chain; },
        orderBy(...values: any[]) { order = values; return chain; },
        then(accept: any, reject: any) { return Promise.resolve().then(() => {
          const name = getTableName(table);
          const query = expression ? dialect.sqlToQuery(expression) : undefined;
          reads.push({ table: name, condition: query, order: order.map(item => dialect.sqlToQuery(item).sql) });
          if (source.failure === name) throw new Error(`Synthetic ${name} failure`);
          const aliases = Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, value]: any) => [value.name, key]));
          const rows = tables[name].filter(row => {
            if (!query) return true;
            let parameter = 0;
            const clauses = [...query.sql.matchAll(/`[^`]+`\.`([^`]+)` (in \([^)]*\)|= \?)/g)];
            if (!clauses.length) throw new Error(`Unsupported query: ${query.sql}`);
            return clauses.map(match => {
              const count = (match[2].match(/\?/g) || []).length;
              const values = query.params.slice(parameter, parameter + count); parameter += count;
              return values.includes(row[aliases[match[1]]]);
            }).every(Boolean);
          });
          return rows.map(row => structuredClone(row)).sort((a, b) => {
            for (const value of order) {
              const column = dialect.sqlToQuery(value).sql.match(/`[^`]+`\.`([^`]+)` asc/)?.[1];
              if (!column) throw new Error("Unexpected ordering");
              const key = aliases[column];
              if (a[key] < b[key]) return -1;
              if (a[key] > b[key]) return 1;
            }
            return 0;
          });
        }).then(accept, reject); },
      };
      return chain;
    },
    insert() { throw new Error("Board must not insert"); },
    transaction() { throw new Error("Board must not write or open a mutation transaction"); },
  };
  driver.source = source;
  return source;
}
beforeEach(() => { vi.stubEnv("DATABASE_URL", "mock-driver-only-no-network"); vi.clearAllMocks(); driver.allowed = true; boardFixture(); });
afterAll(() => vi.unstubAllEnvs());

describe("nullable Drizzle feed metadata and actual flock schemas", () => {
  it("has exactly the nullable approved enums and JSON source column without inferred defaults", () => {
    const method = getTableColumns(flocks).feedingMethod;
    const records = getTableColumns(flockDailyRecords);
    expect(method.enumValues).toEqual(["bags", "silos", "mixed"]);
    expect(records.feedMeasurement.enumValues).toEqual(["recorded", "estimated", "unmeasured"]);
    expect(records.feedSources.getSQLType()).toBe("json");
    for (const column of [method, records.feedMeasurement, records.feedSources]) {
      expect(column.notNull).toBe(false); expect(column.default).toBeUndefined();
    }
  });
  it.each(["bags", "silos", "mixed", null, undefined])("real flock create/update accept %j", value => {
    expect(flockCreateSchema.parse(flockInput({ feedingMethod: value })).feedingMethod).toBe(value);
    expect(flockUpdateSchema.parse({ id: 1, feedingMethod: value }).feedingMethod).toBe(value);
  });
  it.each(["silo_a", "", "bag", [], 0])("real flock schemas reject unknown feeding method %j", value => {
    expect(flockCreateSchema.safeParse(flockInput({ feedingMethod: value })).success).toBe(false);
    expect(flockUpdateSchema.safeParse({ id: 1, feedingMethod: value }).success).toBe(false);
  });
  it.each(["bags", "silos", "mixed", null, undefined])("real flock router create persists %j and preserves saved count/allocation behavior", async value => {
    const source = flockFixture(); driver.source = source;
    await caller().flocks.create(flockInput({ feedingMethod: value }));
    expect(source.data.flocks[1]).toMatchObject({ feedingMethod: value ?? null, currentCount: 100, initialCount: 100, status: "planned" });
    expect(source.data.user_activity_logs[0].userId).toBe(9001);
  });
  it.each([{}, { feedingMethod: undefined }, { feedingMethod: null }, { feedingMethod: "bags" }])("real flock router update preserves omissions or explicitly clears/replaces %j", async patch => {
    const source = flockFixture(); driver.source = source;
    const before = structuredClone(source.data);
    await caller().flocks.update({ id: 1, notes: "changed", ...patch });
    expect(source.data.flocks[0]).toMatchObject({ feedingMethod: patch.feedingMethod === undefined ? "mixed" : patch.feedingMethod, currentCount: 63, status: "harvesting", starterAllocationKgPerBird: "0.900" });
    expect(source.data.reminders).toEqual(before.reminders);
    expect(source.data.flock_vaccination_schedules).toEqual(before.flock_vaccination_schedules);
    const write = source.attempts.find(attempt => attempt.operation === "update")!.patch;
    if (patch.feedingMethod === undefined) expect(write).not.toHaveProperty("feedingMethod");
  });
  it("flock metadata rolls back with the existing atomic success audit", async () => {
    const source = flockFixture(); driver.source = source;
    const before = structuredClone(source.data); source.fail("insert", "user_activity_logs");
    await expect(caller().flocks.update({ id: 1, feedingMethod: "bags" })).rejects.toThrow("Synthetic insert failure");
    expect(source.data).toEqual(before); expect(source.rollbacks).toBe(1);
  });
});

describe("real protected board endpoint and actual injected read-only query", () => {
  it("defaults to planned/active/harvesting; reads each table once and all selected records chronologically", async () => {
    const source = boardFixture(); const before = structuredClone(source.tables);
    const result = await caller().operationsBoard.get({});
    expect(result.flocks.map(row => row.id)).toEqual([1, 3, 2]);
    expect(result.houses.map(row => row.id)).toEqual([1, 2]);
    expect(result.records.map(row => row.id)).toEqual([2, 3, 4]);
    expect(result.records[2]).toMatchObject({ feedConsumed: "12.50", feedSources: ["silo_a", "silo_b"], feedMeasurement: "estimated" });
    expect(result.flocks[2]).toMatchObject({ currentCount: 72, feedingMethod: "silos", starterAllocationKgPerBird: "0.123" });
    expect(Object.keys(result).sort()).toEqual(["flocks", "houses", "records", "timezone", "refreshedAt"].sort());
    expect(Number.isFinite(Date.parse(result.refreshedAt))).toBe(true);
    expect(source.reads.map(read => read.table).sort()).toEqual(["flocks", "houses", "flock_daily_records"].sort());
    expect(source.reads.find(read => read.table === "flock_daily_records")!.condition!.params).toEqual([1, 3, 2]);
    expect(source.reads.find(read => read.table === "flock_daily_records")!.order).toEqual(["`flock_daily_records`.`recordDate` asc", "`flock_daily_records`.`id` asc"]);
    expect(source.settings).toHaveBeenCalledTimes(1); expect(source.tables).toEqual(before);
  });
  it("allows omitted input via the actual endpoint", async () => {
    expect((await caller().operationsBoard.get()).flocks).toHaveLength(3);
    expect(operationsBoardInputSchema.parse(undefined)).toEqual({});
  });
  it("includeClosed includes both completed and cancelled without leaking unrelated records", async () => {
    const result = await caller().operationsBoard.get({ includeClosed: true });
    expect(result.flocks.map(row => row.id).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(result.records).toHaveLength(5); expect(result.records.some(row => row.flockId === 999)).toBe(false);
  });
  it("house filter scopes flocks and full records while retaining the one house filter list", async () => {
    const source = boardFixture(); const result = await caller().operationsBoard.get({ houseId: 2, includeClosed: true });
    expect(result.flocks.map(row => row.id)).toEqual([2, 4]);
    expect(result.records.map(row => row.flockId)).toEqual([4, 2]);
    expect(result.houses).toHaveLength(2);
    expect(source.reads.find(read => read.table === "flocks")!.condition!.params).toEqual(["planned", "active", "harvesting", "completed", "cancelled", 2]);
  });
  it("empty selection never performs an unbounded daily-record read", async () => {
    const source = boardFixture(); const result = await caller().operationsBoard.get({ houseId: 999 });
    expect(result.flocks).toEqual([]); expect(result.records).toEqual([]);
    expect(source.reads.map(read => read.table)).toEqual(["flocks", "houses"]);
  });
  it("anonymous callers are denied before any database/settings access", async () => {
    const source = boardFixture();
    await expect(caller(null).operationsBoard.get({})).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(source.reads).toEqual([]); expect(source.settings).not.toHaveBeenCalled();
  });
  it.each([{ houseId: 0 }, { houseId: -1 }, { houseId: 1.1 }, { houseId: Infinity }, { houseId: "1" }, { includeClosed: "true" }, { id: 1 }])("invalid board input %j is rejected before reads", async input => {
    const source = boardFixture();
    await expect(caller().operationsBoard.get(input as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(source.reads).toEqual([]); expect(source.settings).not.toHaveBeenCalled();
  });
  it.each(["UTC", "America/New_York", "  Africa/Johannesburg  "])("preserves configured company timezone %j", async timezone => {
    const source = boardFixture(); source.configured = { timezone };
    expect((await caller().operationsBoard.get({})).timezone).toBe(timezone.trim());
  });
  it("explicit Johannesburg fallback is used only for genuinely absent settings", async () => {
    const source = boardFixture(); source.configured = null;
    expect((await caller().operationsBoard.get({})).timezone).toBe("Africa/Johannesburg");
  });
  it.each([{}, { timezone: null }, { timezone: "" }, { timezone: "   " }, { timezone: "Not/A_Real_Zone" }])("configured invalid or missing timezone %j fails visibly", async settings => {
    const source = boardFixture(); source.configured = settings;
    await expect(caller().operationsBoard.get({})).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
  it.each(["flocks", "houses", "flock_daily_records", "settings"])("surfaces %s failures rather than reporting a successful refresh", async table => {
    const source = boardFixture(); source.failure = table;
    await expect(caller().operationsBoard.get({})).rejects.toThrow("Synthetic");
  });
  it("standalone query accepts only its injected DB/settings and stamps after successful reads", async () => {
    const source = boardFixture();
    const result = await getOperationsBoard(source as any, { houseId: 1 }, source.settings, () => new Date("2026-12-12T01:02:03Z"));
    expect(result.refreshedAt).toBe("2026-12-12T01:02:03.000Z"); expect(result.records.map(row => row.flockId)).toEqual([3, 1]);
  });
  it("does not silently turn an unavailable endpoint DB into an empty board", async () => {
    const spy = vi.spyOn(db, "getDb").mockResolvedValueOnce(null);
    try { await expect(caller().operationsBoard.get({})).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" }); }
    finally { spy.mockRestore(); }
  });
});

describe("real daily router schemas, stored helper schemas, and metadata persistence", () => {
  it.each([
    { feedSources: ["bags"], feedMeasurement: "recorded", feedConsumed: 12.5 },
    { feedSources: ["silo_a", "silo_b"], feedMeasurement: "estimated", feedConsumed: 12.5 },
    { feedSources: ["bags", "silo_a", "silo_b"], feedMeasurement: "recorded", feedConsumed: 0 },
    { feedSources: [], feedMeasurement: null, feedConsumed: 0 },
    { feedSources: null, feedMeasurement: "unmeasured", feedConsumed: 0 },
  ])("create persists one existing daily total, never splitting multiple sources: %j", async metadata => {
    const source = dailyFixture([]);
    await caller().flocks.createDailyRecord(dailyInput(metadata));
    expect(source.rows.size).toBe(1);
    expect(source.rows.get(1)).toMatchObject({ ...metadata, feedConsumed: String(metadata.feedConsumed), recordedBy: 9001, mortality: 0, culls: null });
    expect(source.audits).toHaveLength(1);
  });
  it("old daily creates remain unspecified; there is no feeding-method-to-source inference", async () => {
    const source = dailyFixture([]); await caller().flocks.createDailyRecord(dailyInput());
    expect(source.rows.get(1)).toMatchObject({ feedSources: null, feedMeasurement: null, feedConsumed: "0" });
  });
  it.each([{}, { feedSources: undefined, feedMeasurement: undefined }, { feedSources: null, feedMeasurement: null }, { feedSources: ["silo_a"], feedMeasurement: "recorded" }])("unrelated daily update preserves omitted metadata or explicitly clears/replaces %j", async metadata => {
    const original = dailyRow(); const source = dailyFixture();
    await caller().flocks.updateDailyRecord({ id: 1, flockId: 42, notes: "updated", ...metadata } as any);
    expect(source.rows.get(1)).toMatchObject({ mortality: 7, culls: 2, cullReason: "injury", feedConsumed: "12.50", feedSources: metadata.feedSources === undefined ? original.feedSources : metadata.feedSources, feedMeasurement: metadata.feedMeasurement === undefined ? original.feedMeasurement : metadata.feedMeasurement });
    if (metadata.feedSources === undefined) expect(source.writes[0].patch).not.toHaveProperty("feedSources");
    if (metadata.feedMeasurement === undefined) expect(source.writes[0].patch).not.toHaveProperty("feedMeasurement");
  });
  it.each([
    { feedSources: ["silo_c"] }, { feedSources: ["silos"] }, { feedSources: ["bags", "bags"] },
    { feedSources: ["silo_a", "silo_a"] }, { feedSources: "bags" }, { feedMeasurement: "approximate" },
    { feedConsumed: -1 }, { feedConsumed: Infinity }, { feedConsumed: -Infinity }, { feedConsumed: NaN },
    { feedMeasurement: "unmeasured", feedConsumed: 1 }, { extra: true },
  ])("both actual daily router schemas reject invalid explicitly supplied %j before writes", async metadata => {
    const source = dailyFixture([]);
    await expect(caller().flocks.createDailyRecord(dailyInput(metadata))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().flocks.updateDailyRecord({ id: 1, flockId: 42, notes: "must-not-save", ...metadata } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(source.writes).toEqual([]); expect(source.locks).toEqual([]); expect(source.audits).toEqual([]);
  });
  it.each([
    { feedSources: ["unknown"] }, { feedSources: ["silo_b", "silo_b"] }, { feedMeasurement: "bad" },
    { feedConsumed: "-1" }, { feedConsumed: "Infinity" }, { feedConsumed: "NaN" }, { feedConsumed: "" },
    { feedMeasurement: "unmeasured", feedConsumed: "12" },
  ])("real stored helper strict schemas reject %j without mocking mutations", async metadata => {
    const source = dailyFixture();
    await expect(createDailyRecordMutation(source as any, { flockId: 42, recordDate: timestamp, dayNumber: 11, ...metadata } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(updateDailyRecordMutation(source as any, { id: 1, flockId: 42, ...metadata } as any, timestamp)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(source.writes).toEqual([]); expect(source.locks).toEqual([]);
  });
  it.each([{}, { feedConsumed: 0 }])("unmeasured create accepts zero or absent total %j and preserves its label", async patch => {
    const source = dailyFixture([]);
    await caller().flocks.createDailyRecord(dailyInput({ feedSources: ["silo_a"], feedMeasurement: "unmeasured", ...patch }));
    expect(source.rows.get(1)).toMatchObject({ feedConsumed: "0", feedMeasurement: "unmeasured", feedSources: ["silo_a"] });
  });
  it("unmeasured metadata-only update does not rewrite an omitted legacy numeric total or unrelated fields", async () => {
    const original = dailyRow(); const source = dailyFixture();
    await caller().flocks.updateDailyRecord({ id: 1, flockId: 42, feedMeasurement: "unmeasured" });
    expect(source.rows.get(1)).toMatchObject({ ...original, feedMeasurement: "unmeasured" });
    expect(source.writes[0].patch).not.toHaveProperty("feedConsumed");
  });
  it("stored unmeasured status rejects a supplied positive total when metadata is omitted", async () => {
    const original = dailyRow({ feedMeasurement: "unmeasured", feedConsumed: "0" });
    const source = dailyFixture([original]);
    await expect(caller().flocks.updateDailyRecord({ id: 1, flockId: 42, feedConsumed: 15, notes: "must-not-save" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(source.rows.get(1)).toEqual(original); expect(source.writes).toEqual([]); expect(source.audits).toEqual([]);
  });
  it.each(["recorded", "estimated", null])("explicit measurement change to %j allows a newly quantified total", async measurement => {
    const source = dailyFixture([dailyRow({ feedMeasurement: "unmeasured", feedConsumed: "0" })]);
    await caller().flocks.updateDailyRecord({ id: 1, flockId: 42, feedMeasurement: measurement as any, feedConsumed: 15 });
    expect(source.rows.get(1)).toMatchObject({ feedMeasurement: measurement, feedConsumed: "15" });
  });
  it("stored unmeasured label with an omitted total preserves unrelated legacy history", async () => {
    const original = dailyRow({ feedMeasurement: "unmeasured", feedConsumed: "-15" });
    const source = dailyFixture([original]);
    await caller().flocks.updateDailyRecord({ id: 1, flockId: 42, notes: "only note" });
    expect(source.rows.get(1)).toMatchObject({ ...original, notes: "only note" });
    expect(source.writes[0].patch).not.toHaveProperty("feedConsumed");
  });
  it("metadata-only write failure leaves all stored fields and success audit untouched", async () => {
    const source = dailyFixture(); const original = structuredClone(source.rows.get(1)); source.failNextWrite();
    await expect(caller().flocks.updateDailyRecord({ id: 1, flockId: 42, feedSources: null, feedMeasurement: null })).rejects.toThrow("Synthetic conditional write failed");
    expect(source.rows.get(1)).toEqual(original); expect(source.writes).toEqual([]); expect(source.audits).toEqual([]);
  });
  it("unrelated edits preserve invalid legacy feed/loss values, rather than rejecting or sanitizing history", async () => {
    const original = dailyRow({ feedConsumed: "-15", mortality: -4, culls: null, cullReason: null, feedMeasurement: null, feedSources: null });
    const source = dailyFixture([original]);
    await caller().flocks.updateDailyRecord({ id: 1, flockId: 42, notes: "only note" });
    expect(source.rows.get(1)).toMatchObject({ ...original, notes: "only note" });
    expect(source.writes[0].patch).not.toHaveProperty("feedConsumed");
  });
  it("metadata and loss changes persist atomically with the complete expected loss tuple", async () => {
    const source = dailyFixture();
    await caller().flocks.updateDailyRecord({ id: 1, flockId: 42, losses: { foundDead: 4, culls: 3 }, expectedLosses: { mortality: 7, culls: 2, cullReason: "injury" }, feedSources: ["silo_b"], feedMeasurement: "recorded" });
    expect(source.rows.get(1)).toMatchObject({ mortality: 7, culls: 3, cullReason: "injury", feedSources: ["silo_b"], feedMeasurement: "recorded" });
    expect(source.audits).toHaveLength(1);
  });
  it.each(["stale", "writeFailure", "zeroMatch"])("existing %s loss/persistence failure rejects all metadata and no success audit", async failure => {
    const source = dailyFixture(); const original = structuredClone(source.rows.get(1));
    if (failure === "writeFailure") source.failNextWrite();
    if (failure === "zeroMatch") source.skipNextWrite();
    await expect(caller().flocks.updateDailyRecord({ id: 1, flockId: 42, losses: { foundDead: 3, culls: 3 }, expectedLosses: { mortality: failure === "stale" ? 8 : 7, culls: 2, cullReason: "injury" }, feedSources: null, feedMeasurement: "recorded", notes: "must-not-save" })).rejects.toBeDefined();
    expect(source.rows.get(1)).toEqual(original); expect(source.writes).toEqual([]); expect(source.audits).toEqual([]);
  });
  it("anonymous daily create/update are blocked before reads, mutations, and audits", async () => {
    const source = dailyFixture();
    await expect(caller(null).flocks.createDailyRecord(dailyInput({ feedSources: ["bags"] }))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller(null).flocks.updateDailyRecord({ id: 1, flockId: 42, feedSources: null })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(source.writes).toEqual([]); expect(source.locks).toEqual([]); expect(source.audits).toEqual([]);
  });
});
