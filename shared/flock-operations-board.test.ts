import { describe, expect, it } from "vitest";
import { buildFlockBoardTile, feedSourcesLabel, feedingMethodLabel, groupBoardReminders, type BoardFlock, type BoardFeedRecord } from "./flock-operations-board";
const flock = (extra: Partial<BoardFlock> = {}): BoardFlock => ({ id: 1, flockNumber: "TEST", houseId: 1, status: "active", placementDate: "2026-12-12 00:00:00", initialCount: 1000, currentCount: 900, feedingMethod: "bags", starterFromDay: 0, starterToDay: 10, growerFromDay: 11, growerToDay: 24, finisherFromDay: 25, finisherToDay: 42, starterAllocationKgPerBird: "0.693", growerAllocationKgPerBird: "1.094", finisherAllocationKgPerBird: "0.733", ...extra });
const record = (extra: Partial<BoardFeedRecord> = {}): BoardFeedRecord => ({ id: 1, flockId: 1, recordDate: "2026-12-12 00:00:00", dayNumber: 0, feedType: "starter", feedConsumed: "100", feedSources: ["bags"], feedMeasurement: "recorded", ...extra });
const tile = (f: Partial<BoardFlock> = {}, r: BoardFeedRecord[] = [record()], today = "2026-12-12") => buildFlockBoardTile(flock(f), r, today);
describe("Actual board domain calculations", () => {
  it("uses the saved ration and original placed count, not the live/loss-based count", () => {
    const phase = tile().phases[0]; expect(phase.budgetKg).toBe(693); expect(phase.consumedKg).toBe(100); expect(phase.balanceKg).toBe(593);
    expect(tile({ currentCount: 1 }).phases[0].budgetKg).toBe(693);
  });
  it.each([null, undefined, "", "0", "-1", "bad", Infinity])("does not substitute hard-coded ration for %s", allocation => {
    const result = tile({ starterAllocationKgPerBird: allocation as any }); expect(result.phases[0].budgetKg).toBeNull(); expect(result.tone).toBe("neutral");
  });
  it.each([["89.999", "green"], ["90.000", "amber"], ["99.999", "amber"], ["100.000", "red"], ["100.001", "red"]])("compares full precision at %s%%", (used, tone) => {
    const result = tile({ starterAllocationKgPerBird: "0.100" }, [record({ feedConsumed: used })]); expect(result.tone).toBe(tone);
  });
  it("reports reached vs exceeded and keeps negative allowance explicit", () => {
    expect(tile({}, [record({ feedConsumed: "693" })]).statusLabel).toContain("reached");
    const result = tile({}, [record({ feedConsumed: "719.6" })]); expect(result.statusLabel).toContain("exceeded"); expect(result.phases[0].balanceKg).toBeCloseTo(-26.6);
  });
  it("sums each recorded feed type, flags phase mismatch and never reclassifies", () => {
    const result = tile({}, [record({ feedType: "grower", feedConsumed: "50" })]); expect(result.phases[0].consumedKg).toBeNull(); expect(result.phases[1].consumedKg).toBe(50); expect(result.issues).toContain("Recorded feed type differs from configured phase/day");
  });
  it("does not require weighings, gains or FCR", () => { expect(tile().phases[0].consumedKg).toBe(100); expect(tile().tone).toBe("green"); });
  it("keeps no records as unavailable, not zero consumption", () => {
    const result = tile({}, []); expect(result.phases[0].consumedKg).toBeNull(); expect(result.phases[0].percent).toBeNull(); expect(result.tone).toBe("neutral");
  });
  it("shows a planned flock as not started, without a fabricated feed total", () => {
    const result = tile({ status: "planned", placementDate: "2026-12-14 00:00:00" }, []); expect(result.statusLabel).toBe("Not started"); expect(result.phases[0].budgetKg).toBe(693); expect(result.phases[0].consumedKg).toBeNull();
  });
  it("does not flag a completed starter phase reaching budget as current-phase red", () => {
    const result = tile({ starterToDay: 0, growerFromDay: 1, growerToDay: 24 }, [record({ feedConsumed: "693" }), record({ id: 2, recordDate: "2026-12-13", dayNumber: 1, feedType: "grower", feedConsumed: "5" })], "2026-12-13"); expect(result.currentPhase).toBe("grower"); expect(result.tone).toBe("green");
  });
  it.each(["completed", "cancelled"])("closed %s flocks are historical and neutral", status => { expect(tile({ status }, [record({ feedConsumed: "1000" })]).tone).toBe("neutral"); });
  it("does not convert visual-only silos or zero placeholder into measured consumption", () => {
    const result = tile({ feedingMethod: "silos" }, [record({ feedSources: ["silo_a"], feedMeasurement: "unmeasured", feedConsumed: "0" })]); expect(result.tone).toBe("neutral"); expect(result.phases[0].consumedKg).toBeNull(); expect(result.phases[0].percent).toBeNull(); expect(result.statusLabel).toContain("not measured");
  });
  it("labels an estimated total and never gives it a reassuring green", () => {
    const result = tile({}, [record({ feedMeasurement: "estimated" })]); expect(result.phases[0].basis).toBe("estimated"); expect(result.tone).toBe("amber");
  });
  it("preserves legacy quantities but flags unspecified measurement and source", () => {
    const result = tile({}, [record({ feedMeasurement: null, feedSources: null })]); expect(result.phases[0].consumedKg).toBe(100); expect(result.phases[0].basis).toBe("unspecified"); expect(result.tone).toBe("amber");
  });
  it("identifies multiple sources without counting the daily total twice", () => {
    const result = tile({ feedingMethod: "mixed" }, [record({ feedSources: ["bags", "silo_a", "silo_b"] })]); expect(result.phases[0].consumedKg).toBe(100); expect(feedSourcesLabel(["bags", "silo_a", "silo_b"])).toBe("Bags + Silo A + Silo B");
  });
  it("marks incomplete mixed measured/unmeasured days without an exact percentage", () => {
    const result = tile({}, [record(), record({ id: 2, feedMeasurement: "unmeasured", feedConsumed: "0" })]); expect(result.phases[0].consumedKg).toBe(100); expect(result.phases[0].percent).toBeNull(); expect(result.tone).toBe("neutral");
  });
  it.each([null, "", "-5", "not-a-number", Infinity, NaN])("invalid quantity %s is not a recorded zero", amount => {
    const result = tile({}, [record({ feedConsumed: amount as any })]); expect(result.phases[0].consumedKg).toBeNull(); expect(result.issues).toContain("Feed quantity missing or invalid");
  });
  it("flags duplicate daily entries without hiding them", () => { const result = tile({}, [record(), record({ id: 2 })]); expect(result.phases[0].consumedKg).toBe(200); expect(result.tone).toBe("amber"); });
  it("counts explicit recorded zero but not a missing record", () => { expect(tile({}, [record({ feedConsumed: "0" })]).phases[0].consumedKg).toBe(0); expect(tile({}, []).phases[0].consumedKg).toBeNull(); });
  it("ignores another flock's records and sorts dates independently of input order", () => {
    const result = tile({}, [record({ id: 2, flockId: 2, feedConsumed: "999" }), record()]); expect(result.phases[0].consumedKg).toBe(100); expect(result.latestRecordDate).toBe("2026-12-12");
  });
  it("detects gaps through yesterday, not the unfinished current day", () => {
    const result = tile({}, [record(), record({ id: 3, recordDate: "2026-12-14", dayNumber: 2 })], "2026-12-14"); expect(result.missingDates).toEqual(["2026-12-13"]); expect(result.tone).toBe("amber");
  });
  it("uses calendar dates without shifting midnight in South Africa", () => { const result = tile({}, [record({ recordDate: new Date("2026-12-12T00:00:00Z") })]); expect(result.age).toBe(0); expect(result.latestRecordDate).toBe("2026-12-12"); });
  it("rejects invalid calendar date and never defaults an invalid placement to today", () => { expect(() => tile({}, [], "2026-02-30")).toThrow(); expect(tile({ placementDate: "invalid" }).age).toBeNull(); });
  it("does not choose arbitrarily between overlapping configured phases", () => { expect(tile({ growerFromDay: 0 }).currentPhase).toBeNull(); });
  it("excludes future and before-placement records", () => {
    const result = tile({}, [record({ recordDate: "2026-12-11" }), record({ id: 2, recordDate: "2026-12-13" })]); expect(result.phases[0].consumedKg).toBeNull();
  });
  it("detects an inconsistent stored day without overriding recorded feed type", () => { expect(tile({}, [record({ dayNumber: 5 })]).issues).toContain("Recorded day does not match its date"); });
  it("keeps record inputs unchanged", () => { const rows = [record()]; const before = JSON.stringify(rows); tile({}, rows); expect(JSON.stringify(rows)).toBe(before); });
});
describe("Actual reminder calendar grouping and method labels", () => {
  it("separates pending overdue/today/upcoming and sorts them by date", () => {
    const result = groupBoardReminders([{ id: 4, status: "pending", dueDate: "2026-12-15" }, { id: 2, status: "pending", dueDate: "2026-12-12 18:00:00" }, { id: 1, status: "pending", dueDate: "2026-12-11" }, { id: 3, status: "completed", dueDate: "2026-12-11" }], "2026-12-12"); expect(result.overdue.map(x => x.id)).toEqual([1]); expect(result.today.map(x => x.id)).toEqual([2]); expect(result.upcoming.map(x => x.id)).toEqual([4]);
  });
  it("keeps invalid dates visible for review", () => { expect(groupBoardReminders([{ id: 1, status: "pending", dueDate: "bad" }], "2026-12-12").invalid).toHaveLength(1); });
  it.each([["bags", "Bags"], ["silos", "House silos"], ["mixed", "Mixed"], [null, "Not specified"]])("labels %s without inference", (value, label) => { expect(feedingMethodLabel(value as any)).toBe(label); });
});
