import { describe, expect, it } from "vitest";
import { getRossObjective } from "@shared/ross308-reference";
import type { RossWeightSample } from "@shared/ross-flock-metrics";
import { ROSS_PROGRESSION_POLICY, rossGrowthProgression, rossWeightObjectiveText } from "./ross-flock-display";

function sample(day: number, weightKg: number): RossWeightSample {
  return { day, date: new Date(Date.UTC(2026, 9, 1 + day)).toISOString().slice(0, 10), weightKg };
}

function expectUnavailable(result: ReturnType<typeof rossGrowthProgression>) {
  expect(result.label).toBe("N/A");
  expect(result.className).toBe("text-muted-foreground");
  expect(result.deviationPct).toBeNull();
  expect(result.reason).toEqual(expect.any(String));
}

describe("Ross measured-span growth progression", () => {
  it("keeps 33g → 202g on track for 169g measured gain despite the 5.16% weight deficit", () => {
    const result = rossGrowthProgression([sample(0, 0.033), sample(7, 0.202)]);
    expect(result).toMatchObject({ title: "Growth since placement", label: "On track", reason: null });
    expect(result.className).toContain("text-blue-");
    expect(result.actualGainKg).toBeCloseTo(0.169, 14);
    expect(result.referenceGainKg).toBe(0.213 - 0.044);
    expect(result.deviationPct).toBeCloseTo(0, 12);
    const weightDeviation = (0.202 - 0.213) / 0.213 * 100;
    expect(rossWeightObjectiveText(weightDeviation)).toBe("5.16% below");
    expect(ROSS_PROGRESSION_POLICY.startsWith("Application planning policy (not a breeder standard)")).toBe(true);
    expect(ROSS_PROGRESSION_POLICY).toContain("−5% to +5% inclusive");
    expect(ROSS_PROGRESSION_POLICY).toContain("exactly those same two ages");
  });

  it("flags slow gain from a heavy placement rather than grading latest body weight", () => {
    const result = rossGrowthProgression([sample(0, 0.1), sample(7, 0.24)]);
    expect(0.24).toBeGreaterThan(getRossObjective(7)!.weightKg);
    expect(result.label).toBe("Below track");
    expect(result.className).toContain("text-amber-");
    expect(result.actualGainKg).toBe(0.24 - 0.1);
    expect(result.deviationPct).toBe(((0.24 - 0.1) / (0.213 - 0.044) - 1) * 100);
  });

  it("uses the first actual weighing and exact endpoint references through Day 56, ignoring intervening trends", () => {
    const first = sample(7, 0.2);
    const latest = sample(56, 4.4);
    const result = rossGrowthProgression([first, sample(14, 0.9), latest]);
    expect(result.title).toBe("Growth since first weighing");
    expect(result.start).toEqual(first);
    expect(result.end).toEqual(latest);
    expect(result.actualGainKg).toBe(4.4 - 0.2);
    expect(result.referenceGainKg).toBe(4.318 - 0.213);
    expect(result.deviationPct).toBe(((4.4 - 0.2) / (4.318 - 0.213) - 1) * 100);
    expect(result.reason).toBeNull();
  });

  it("sorts a copy by measured chronology without mutating frozen input or samples", () => {
    const first = Object.freeze(sample(0, 0.04));
    const middle = Object.freeze(sample(7, 0.2));
    const latest = Object.freeze(sample(14, 0.5));
    const samples = Object.freeze([latest, first, middle]);
    const result = rossGrowthProgression(samples);
    expect(result).toEqual(rossGrowthProgression([first, middle, latest]));
    expect(result.start).toEqual(first);
    expect(result.end).toEqual(latest);
    expect(samples).toEqual([latest, first, middle]);
    expect(result.actualGainKg).toBe(0.5 - 0.04);
    expect(result.referenceGainKg).toBe(0.533 - 0.044);
  });

  it("preserves unsupported measured endpoints instead of choosing an earlier convenient pair", () => {
    const first = sample(0, 0.04);
    const latest = sample(57, 4.5);
    const result = rossGrowthProgression([sample(56, 4.3), latest, first]);
    expectUnavailable(result);
    expect(result.start).toEqual(first);
    expect(result.end).toEqual(latest);
    expect(result.actualGainKg).toBe(4.5 - 0.04);
    expect(result.referenceGainKg).toBeNull();
    expect(result.reason).toContain("0–56");
    const unsupportedStart = rossGrowthProgression([sample(57, 4.5), sample(60, 4.8)]);
    expectUnavailable(unsupportedStart);
    expect(unsupportedStart.title).toBe("Growth since first weighing");
    expect(unsupportedStart.start?.day).toBe(57);
    expect(unsupportedStart.end?.day).toBe(60);
  });

  it.each([0.2, 0.15])("retains legitimate zero or negative measured gain ending at %s kg", endWeight => {
    const result = rossGrowthProgression([sample(7, 0.2), sample(14, endWeight)]);
    expect(result.label).toBe("Below track");
    expect(result.reason).toBeNull();
    expect(result.actualGainKg).toBe(endWeight - 0.2);
    expect(result.referenceGainKg).toBe(0.533 - 0.213);
    expect(result.deviationPct).toBe(((endWeight - 0.2) / (0.533 - 0.213) - 1) * 100);
    expect(Number.isFinite(result.deviationPct)).toBe(true);
  });

  it.each([
    { name: "no weighings", samples: [], title: "Growth since placement", endpoint: null },
    { name: "placement only", samples: [sample(0, 0.033)], title: "Growth since placement", endpoint: sample(0, 0.033) },
    { name: "first weighing only, without synthetic Day 0", samples: [sample(7, 0.2)], title: "Growth since first weighing", endpoint: sample(7, 0.2) },
  ])("requires two measured ages: $name", ({ samples, title, endpoint }) => {
    const result = rossGrowthProgression(samples);
    expectUnavailable(result);
    expect(result.title).toBe(title);
    expect(result.start).toEqual(endpoint);
    expect(result.end).toEqual(endpoint);
    expect(result.actualGainKg).toBeNull();
    expect(result.referenceGainKg).toBeNull();
    expect(result.reason).toContain("two valid measured weighings");
  });

  it("rejects every malformed sample, including middle rows, rather than silently filtering", () => {
    const middle = sample(7, 0.2);
    const malformed: unknown[] = [
      ...[0, -0.2, NaN, Infinity, -Infinity, null, undefined, "0.2"].map(weightKg => ({ ...middle, weightKg })),
      ...[-1, 1.5, NaN, Infinity, null, undefined, "7"].map(day => ({ ...middle, day })),
      ...["", "bad", "2026-02-30", "2026-13-01", "2026-2-03", "2026-10-08T00:00:00Z", null, undefined].map(date => ({ ...middle, date })),
      null, undefined, {},
    ];
    malformed.forEach(row => {
      const result = rossGrowthProgression([sample(0, 0.04), row as RossWeightSample, sample(14, 0.5)]);
      expectUnavailable(result);
      expect(result.reason).toContain("Invalid measured sample");
      expect(result.actualGainKg).toBeNull();
      expect(result.referenceGainKg).toBeNull();
    });
  });

  it("rejects duplicate ages, duplicate dates, and exact duplicates without selecting a row", () => {
    const first = sample(0, 0.04);
    const duplicatePairs = [
      [sample(7, 0.2), { ...sample(8, 0.25), day: 7 }],
      [sample(7, 0.2), { ...sample(8, 0.25), date: sample(7, 0.2).date }],
      [sample(7, 0.2), sample(7, 0.2)],
    ];
    duplicatePairs.forEach(pair => {
      const result = rossGrowthProgression([first, ...pair, sample(14, 0.5)]);
      expectUnavailable(result);
      expect(result.reason).toContain("Duplicate measured age or date");
      expect(result.actualGainKg).toBeNull();
      expect(result.referenceGainKg).toBeNull();
    });
  });

  it.each([
    { deviation: -5, label: "On track" },
    { deviation: 5, label: "On track" },
    { deviation: -5 - 1e-10, label: "Below track" },
    { deviation: 5 + 1e-10, label: "Above track" },
    { deviation: -5 + 1e-10, label: "On track" },
    { deviation: 5 - 1e-10, label: "On track" },
  ])("classifies $deviation% without rounding away threshold precision", ({ deviation, label }) => {
    const referenceGain = getRossObjective(7)!.weightKg - getRossObjective(0)!.weightKg;
    const first = sample(0, 0.033);
    const latest = sample(7, first.weightKg + referenceGain * (1 + deviation / 100));
    const result = rossGrowthProgression([first, latest]);
    expect(result.label).toBe(label);
    expect(result.reason).toBeNull();
    expect(result.actualGainKg).toBe(latest.weightKg - first.weightKg);
    expect(result.deviationPct).toBe(((latest.weightKg - first.weightKg) / referenceGain - 1) * 100);
    expect(result.deviationPct).toBeCloseTo(deviation, 12);
    if (label === "Above track") expect(result.className).toContain("text-green-");
    if (label === "Below track") expect(result.className).toContain("text-amber-");
    if (label === "On track") expect(result.className).toContain("text-blue-");
  });
});

describe("neutral Ross weight objective text", () => {
  it("uses two absolute decimals and direction, with no old grading or rounding-to-objective", () => {
    expect(rossWeightObjectiveText(-5.164)).toBe("5.16% below");
    expect(rossWeightObjectiveText(5.164)).toBe("5.16% above");
    expect(rossWeightObjectiveText(0)).toBe("At objective");
    expect(rossWeightObjectiveText(-0)).toBe("At objective");
    expect(rossWeightObjectiveText(-0.0001)).toBe("0.00% below");
    expect(rossWeightObjectiveText(0.0001)).toBe("0.00% above");
    expect(rossWeightObjectiveText(-10)).toBe("10.00% below");
  });

  it.each([{ values: [null, undefined, NaN, Infinity, -Infinity] }])("returns N/A for absent or nonfinite deviation", ({ values }) => {
    values.forEach(value => expect(rossWeightObjectiveText(value)).toBe("N/A"));
  });
});
