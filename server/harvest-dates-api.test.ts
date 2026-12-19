import { beforeEach, describe, expect, it, vi } from "vitest";
import type { inferRouterInputs } from "@trpc/server";
import type { TrpcContext } from "./_core/context";
import { flocks, harvestRecords } from "../drizzle/schema";
import { harvestRouter } from "./procedures/harvest";

// Never load the real DB module or the financial permission service. Keep the
// actual router, input parsers, serializers, calculations, and requireUser gate.
const dbMocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  mysqlTimestamp: vi.fn(() => "2026-12-13 12:34:56"),
}));
vi.mock("./db", () => dbMocks);
vi.mock("./financial-data-procedure", async () => {
  const { protectedProcedure } = await import("./_core/trpc");
  return { financialProtectedProcedure: protectedProcedure };
});

type Inputs = inferRouterInputs<typeof harvestRouter>;
type CreateInput = Inputs["create"];
type UpdateInput = Inputs["update"];
type Row = Record<string, unknown>;
type Table = typeof harvestRecords | typeof flocks;
const timestamp = "2026-12-13 12:34:56";
const temporalFields = [
  "harvestDate", "harvestStartTime", "feedWithdrawalStartTime",
  "transportDepartTime", "transportArrivalTime",
] as const;
type TemporalField = typeof temporalFields[number];

function createInput(): CreateInput {
  return {
    flockId: 41,
    harvestDate: "2026-12-13",
    harvestStartTime: "2026-12-13T06:00",
    feedWithdrawalStartTime: "2026-12-13T00:30:00",
    harvestDurationMinutes: 90,
    destination: "Synthetic offline destination",
    chickenCountLoaded: 100,
    totalLoadedWeightKg: 250,
    totalCrates: 10,
    oddCrateCount: 1,
    oddCrateWeightKg: 12.5,
    transportDepartTime: "2026-12-13T07:15",
    transportArrivalTime: "2026-12-13T08:45:00",
    chickenCountDelivered: 98,
    totalDeliveredWeightKg: 245,
    transportMortalities: 2,
    pricePerKg: 20.5,
    paymentTerms: "Synthetic 30 days",
    invoiceReference: "OFFLINE-ONLY",
    notes: "Synthetic harvest",
  };
}

// Literal expectations deliberately do not call the shared serializer or copy
// the route's formulas: a serializer/calculation regression must fail here.
const savedTimes = {
  harvestDate: "2026-12-13 00:00:00",
  harvestStartTime: "2026-12-13 06:00:00",
  feedWithdrawalStartTime: "2026-12-13 00:30:00",
  transportDepartTime: "2026-12-13 07:15:00",
  transportArrivalTime: "2026-12-13 08:45:00",
};
const derived = {
  feedWithdrawalDurationHours: "5.50",
  averageLoadedWeightKg: "2.500",
  travelDurationHours: "1.50",
  averageDeliveredWeightKg: "2.500",
  shrinkagePercentage: "2.00",
  totalRevenue: "5022.50",
};

function context(userId: number | null = 73): TrpcContext {
  return {
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: userId === null ? null : {
      id: userId, openId: null, name: "Offline test user", email: null,
      loginMethod: "email", role: "admin", createdAt: timestamp,
      updatedAt: timestamp, lastSignedIn: null, isActive: 1,
      username: null, passwordHash: null, mustChangePassword: 0, createdBy: null,
    },
  };
}

function setup(userId: number | null = 73) {
  const original: Row = {
    ...createInput(), ...savedTimes, ...derived,
    id: 901, recordedBy: 19, createdAt: "2026-12-13 09:00:00",
    updatedAt: "2026-12-13 09:00:00",
    totalLoadedWeightKg: "250.000", totalDeliveredWeightKg: "245.000",
    oddCrateWeightKg: "12.500", pricePerKg: "20.50",
  };
  const record = { ...original };
  const flock: Row = { id: 41, currentCount: 250, status: "active" };
  const inserts: { table: Table; values: Row }[] = [];
  const updates: { table: Table; values: Row; predicate: unknown }[] = [];
  const reads: { table: Table; predicate: unknown }[] = [];
  const db = {
    select: vi.fn(() => ({
      from: vi.fn((table: Table) => ({
        where: vi.fn(async (predicate: unknown) => {
          reads.push({ table, predicate });
          if (table === harvestRecords) return [{ ...record }];
          if (table === flocks) return [{ ...flock }];
          throw new Error("Unexpected table in offline fake select");
        }),
      })),
    })),
    insert: vi.fn((table: Table) => ({
      values: vi.fn(async (values: Row) => {
        if (table !== harvestRecords) throw new Error("Unexpected insert table");
        inserts.push({ table, values: { ...values } });
        return [{ insertId: 902 }];
      }),
    })),
    update: vi.fn((table: Table) => ({
      set: vi.fn((values: Row) => ({
        where: vi.fn(async (predicate: unknown) => {
          updates.push({ table, values: { ...values }, predicate });
          if (table === harvestRecords) Object.assign(record, values);
          else if (table === flocks) Object.assign(flock, values);
          else throw new Error("Unexpected table in offline fake update");
          return [{ affectedRows: 1 }];
        }),
      })),
    })),
  };
  dbMocks.getDb.mockResolvedValue(db);
  return {
    caller: harvestRouter.createCaller(context(userId)),
    db, inserts, updates, reads, original, record, flock,
  };
}

type Harness = ReturnType<typeof setup>;
function expectNoDbAccess(h: Harness) {
  expect(dbMocks.getDb).not.toHaveBeenCalled();
  expect(dbMocks.mysqlTimestamp).not.toHaveBeenCalled();
  expect(h.db.select).not.toHaveBeenCalled();
  expect(h.db.insert).not.toHaveBeenCalled();
  expect(h.db.update).not.toHaveBeenCalled();
  expect(h.reads).toEqual([]);
  expect(h.inserts).toEqual([]);
  expect(h.updates).toEqual([]);
}
function harvestUpdate(h: Harness): Row {
  expect(h.updates).toHaveLength(1);
  expect(h.updates[0].table).toBe(harvestRecords);
  expect(h.updates[0].predicate).toBeDefined();
  return h.updates[0].values;
}
function expectNoFlockEdit(h: Harness) {
  expect(h.reads.map(read => read.table)).toEqual([harvestRecords]);
  expect(h.updates.every(write => write.table === harvestRecords)).toBe(true);
  expect(h.flock).toEqual({ id: 41, currentCount: 250, status: "active" });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("harvestRouter real createCaller — offline temporal regression", () => {
  it.each([73, 812])("creates exact 13 December wall clocks and preserves all business fields for user %s", async userId => {
    const h = setup(userId);
    // Even an untrusted extra identity must not replace the authenticated ID.
    const input = { ...createInput(), recordedBy: 999 };
    await expect(h.caller.create(input)).resolves.toEqual({ id: 902, success: true });
    expect(h.inserts).toHaveLength(1);
    expect(h.inserts[0].table).toBe(harvestRecords);
    expect(h.inserts[0].values).toEqual({
      ...createInput(), ...savedTimes, ...derived,
      recordedBy: userId, createdAt: timestamp, updatedAt: timestamp,
    });
    expect(h.reads.map(read => read.table)).toEqual([flocks]);
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].table).toBe(flocks);
    expect(h.updates[0].values).toEqual({
      currentCount: 150, status: "harvesting", updatedAt: timestamp,
    });
    expect(dbMocks.getDb).toHaveBeenCalledTimes(2);
  });

  it("preserves nonzero withdrawal seconds instead of truncating to minutes", async () => {
    const h = setup();
    await h.caller.create({ ...createInput(), feedWithdrawalStartTime: "2026-12-13T00:30:17" });
    expect(h.inserts[0].values.feedWithdrawalStartTime).toBe("2026-12-13 00:30:17");
    expect(h.inserts[0].values.feedWithdrawalDurationHours).toBe("5.50");
  });

  it.each([
    { count: 100, status: "active", remaining: 0, nextStatus: "completed" },
    { count: 50, status: "active", remaining: 0, nextStatus: "completed" },
    { count: 250, status: "harvesting", remaining: 150, nextStatus: "harvesting" },
  ])("keeps create flock-count/status behavior: $count / $status", async testCase => {
    const h = setup();
    Object.assign(h.flock, { currentCount: testCase.count, status: testCase.status });
    await h.caller.create(createInput());
    expect(h.updates[0].values).toEqual({
      currentCount: testCase.remaining, status: testCase.nextStatus, updatedAt: timestamp,
    });
  });

  it("accepts omitted optional fields without inventing times, finance, or durations", async () => {
    const h = setup();
    const minimal: CreateInput = {
      flockId: 41, harvestDate: "2026-12-13", harvestStartTime: "2026-12-13T06:00",
      chickenCountLoaded: 100, totalLoadedWeightKg: 250,
    };
    await h.caller.create(minimal);
    expect(h.inserts[0].values).toEqual({
      ...minimal, harvestDate: savedTimes.harvestDate, harvestStartTime: savedTimes.harvestStartTime,
      feedWithdrawalStartTime: undefined, transportDepartTime: undefined,
      transportArrivalTime: undefined, averageLoadedWeightKg: "2.500",
      recordedBy: 73, createdAt: timestamp, updatedAt: timestamp,
    });
  });

  it("keeps optional numeric zeros as numbers and the existing truthy formula guards", async () => {
    const h = setup();
    await h.caller.create({
      ...createInput(), harvestDurationMinutes: 0, totalCrates: 0, oddCrateCount: 0,
      oddCrateWeightKg: 0, chickenCountDelivered: 0, totalDeliveredWeightKg: 0,
      transportMortalities: 0, pricePerKg: 0,
    });
    const saved = h.inserts[0].values;
    for (const field of ["harvestDurationMinutes", "totalCrates", "oddCrateCount",
      "oddCrateWeightKg", "chickenCountDelivered", "totalDeliveredWeightKg",
      "transportMortalities", "pricePerKg"]) expect(saved[field]).toBe(0);
    for (const field of ["averageDeliveredWeightKg", "shrinkagePercentage", "totalRevenue"])
      expect(saved).not.toHaveProperty(field);
  });

  it("notes-only update omits every untouched temporal column and never adjusts the flock", async () => {
    const h = setup();
    await expect(h.caller.update({ id: 901, data: { notes: "Offline notes edit" } }))
      .resolves.toEqual({ success: true });
    const written = harvestUpdate(h);
    expect(written).toEqual({ notes: "Offline notes edit", ...derived, updatedAt: timestamp });
    for (const field of temporalFields) {
      expect(written).not.toHaveProperty(field);
      expect(h.record[field]).toBe(h.original[field]);
    }
    expect(h.record).toEqual({ ...h.original, notes: "Offline notes edit", updatedAt: timestamp });
    expect(h.inserts).toEqual([]);
    expect(dbMocks.getDb).toHaveBeenCalledOnce();
    expectNoFlockEdit(h);
  });

  it("one-clock update preserves the date, other clocks, identity, finance, and flock count", async () => {
    const h = setup();
    await h.caller.update({ id: 901, data: { harvestStartTime: "2026-12-13T07:00" } });
    expect(harvestUpdate(h)).toEqual({
      harvestStartTime: "2026-12-13 07:00:00", ...derived,
      feedWithdrawalDurationHours: "6.50", updatedAt: timestamp,
    });
    expect(h.record).toEqual({
      ...h.original, harvestStartTime: "2026-12-13 07:00:00",
      feedWithdrawalDurationHours: "6.50", updatedAt: timestamp,
    });
    for (const field of temporalFields.filter(field => field !== "harvestStartTime"))
      expect(h.updates[0].values).not.toHaveProperty(field);
    expectNoFlockEdit(h);
  });

  it.each([
    ["harvestDate", "2026-12-14", "2026-12-14 00:00:00"],
    ["feedWithdrawalStartTime", "2026-12-13T00:30:17", "2026-12-13 00:30:17"],
    ["transportDepartTime", "2026-12-13T07:30", "2026-12-13 07:30:00"],
    ["transportArrivalTime", "2026-12-13 09:00:21", "2026-12-13 09:00:21"],
  ] as const)("normalizes a supplied %s without rewriting other temporal fields", async (field, input, expected) => {
    const h = setup();
    await h.caller.update({ id: 901, data: { [field]: input } });
    const written = harvestUpdate(h);
    expect(written[field]).toBe(expected);
    for (const other of temporalFields.filter(other => other !== field)) {
      expect(written).not.toHaveProperty(other);
      expect(h.record[other]).toBe(h.original[other]);
    }
    expectNoFlockEdit(h);
  });

  it.each([
    { loaded: 125, remaining: 225, average: "2.000" },
    { loaded: 50, remaining: 300, average: "5.000" },
    { loaded: 400, remaining: 0, average: "0.625" },
  ])("preserves differential count adjustment and derived weight for $loaded loaded", async testCase => {
    const h = setup();
    await h.caller.update({ id: 901, data: { chickenCountLoaded: testCase.loaded } });
    expect(h.updates.map(write => write.table)).toEqual([harvestRecords, flocks]);
    expect(h.updates[0].values).toEqual({
      chickenCountLoaded: testCase.loaded, ...derived,
      averageLoadedWeightKg: testCase.average, updatedAt: timestamp,
    });
    expect(h.updates[1].values).toEqual({ currentCount: testCase.remaining, updatedAt: timestamp });
    expect(h.flock.status).toBe("active");
    for (const field of temporalFields) expect(h.updates[0].values).not.toHaveProperty(field);
  });

  it("does not adjust flock count when the submitted loaded count is unchanged", async () => {
    const h = setup();
    await h.caller.update({ id: 901, data: { chickenCountLoaded: 100 } });
    expect(harvestUpdate(h)).toEqual({ chickenCountLoaded: 100, ...derived, updatedAt: timestamp });
    expectNoFlockEdit(h);
  });

  const compatibility = [
    {
      label: "Date objects (UTC compatibility)",
      times: {
        harvestDate: new Date("2026-12-13T23:30:00Z"),
        harvestStartTime: new Date("2026-12-13T06:00:00.999Z"),
        feedWithdrawalStartTime: new Date("2026-12-13T00:30:00Z"),
        transportDepartTime: new Date("2026-12-13T07:15:00Z"),
        transportArrivalTime: new Date("2026-12-13T08:45:00Z"),
      },
      expected: savedTimes,
    },
    {
      label: "explicit Z strings",
      times: {
        harvestDate: "2026-12-13T23:30:00Z", harvestStartTime: "2026-12-13T06:00:00Z",
        feedWithdrawalStartTime: "2026-12-13T00:30:00Z",
        transportDepartTime: "2026-12-13T07:15:00Z", transportArrivalTime: "2026-12-13T08:45:00Z",
      },
      expected: savedTimes,
    },
    {
      label: "+02:00 strings (UTC clocks, calendar date label retained)",
      times: {
        harvestDate: "2026-12-13T00:00:00+02:00", harvestStartTime: "2026-12-13T06:00:00+02:00",
        feedWithdrawalStartTime: "2026-12-13T00:30:00+02:00",
        transportDepartTime: "2026-12-13T07:15:00+02:00", transportArrivalTime: "2026-12-13T08:45:00+02:00",
      },
      expected: {
        harvestDate: "2026-12-13 00:00:00", harvestStartTime: "2026-12-13 04:00:00",
        feedWithdrawalStartTime: "2026-12-12 22:30:00",
        transportDepartTime: "2026-12-13 05:15:00", transportArrivalTime: "2026-12-13 06:45:00",
      },
    },
  ];
  for (const testCase of compatibility) {
    it(`create supports ${testCase.label}`, async () => {
      const h = setup();
      await h.caller.create({ ...createInput(), ...testCase.times });
      expect(h.inserts[0].values).toEqual({
        ...createInput(), ...testCase.expected, ...derived,
        recordedBy: 73, createdAt: timestamp, updatedAt: timestamp,
      });
    });
    it(`update supports ${testCase.label}`, async () => {
      const h = setup();
      await h.caller.update({ id: 901, data: testCase.times });
      expect(harvestUpdate(h)).toEqual({ ...testCase.expected, ...derived, updatedAt: timestamp });
      expectNoFlockEdit(h);
    });
  }

  const badDates: unknown[] = [
    "", "not-a-date", "13/12/2026", "2026-02-30", "2025-02-29",
    "2026-13-13", "2026-00-13", "2026-12-00", "2026-12-32",
    "2026-12-13junk", "2026-12-13T24:00", "2026-12-13T06:00+02:60",
    null, new Date(Number.NaN),
  ];
  const badTimes: unknown[] = [
    "", "not-a-time", "06:00", "2026-12-13", "2026-02-30T06:00",
    "2026-12-13T24:00", "2026-12-13T06:60", "2026-12-13T06:00:60",
    "2026-12-13T06:00+24:00", "2026-12-13T06:00+02:60",
    "2026-12-13T06:00Zjunk", null, new Date(Number.NaN),
  ];
  for (const field of temporalFields) {
    const invalidValues = field === "harvestDate" ? badDates : badTimes;
    invalidValues.forEach((value, index) => {
      for (const operation of ["create", "update"] as const) {
        it(`${operation} rejects invalid ${field} case ${index + 1} before getDb or writes`, async () => {
          const h = setup();
          const result = operation === "create"
            ? h.caller.create({ ...createInput(), [field]: value } as CreateInput)
            : h.caller.update({ id: 901, data: { [field]: value } } as UpdateInput);
          await expect(result).rejects.toMatchObject({ code: "BAD_REQUEST" });
          expectNoDbAccess(h);
          expect(h.record).toEqual(h.original);
        });
      }
    });
  }

  it.each(["harvestDate", "harvestStartTime"] as const)("requires %s on create", async field => {
    const h = setup();
    const input: Row = { ...createInput() };
    delete input[field];
    await expect(h.caller.create(input as CreateInput)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expectNoDbAccess(h);
  });

  it.each(["create", "update"] as const)("retains the real protectedProcedure guest rejection for %s", async operation => {
    const h = setup(null);
    const result = operation === "create"
      ? h.caller.create(createInput())
      : h.caller.update({ id: 901, data: { notes: "Guest must not write" } });
    await expect(result).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expectNoDbAccess(h);
  });
});
