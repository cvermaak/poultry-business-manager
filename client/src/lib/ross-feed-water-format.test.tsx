import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RossDailyRecordInput,
  RossFlockMetrics,
  RossGrowthInterval,
} from "@shared/ross-flock-metrics";

const charts = vi.hoisted(() => ({
  nodes: [] as { kind: string; props: Record<string, unknown> }[],
}));
vi.mock("recharts", async () => {
  const React = await import("react");
  const mock =
    (kind: string) =>
    ({
      children,
      ...props
    }: { children?: React.ReactNode } & Record<string, unknown>) => {
      charts.nodes.push({ kind, props });
      return React.createElement("div", { "data-chart-mock": kind }, children);
    };
  return Object.fromEntries(
    [
      "ResponsiveContainer",
      "LineChart",
      "Line",
      "XAxis",
      "YAxis",
      "CartesianGrid",
      "Tooltip",
      "ReferenceDot",
      "Legend",
    ].map((kind) => [kind, mock(kind)]),
  );
});

import { RossFlockPerformance } from "@/components/RossFlockPerformance";
import { computeRossFlockMetrics } from "@shared/ross-flock-metrics";
import { formatRossNumber } from "./ross-flock-display";

const commercialPlan = {
  targetCatchingWeight: "1.700",
  targetDeliveredWeight: "1.600",
  growingPeriod: 42,
};

type ChartNode = (typeof charts.nodes)[number];
type Formatter = (value: unknown, ...args: unknown[]) => unknown;
type DailyChartRow = {
  day: number;
  actualFeedG: number | null;
  breederDailyFeedG: number | null;
  meteredWaterMl: number | null;
};

function fixture({
  lastDay = 5,
  recordsByDay = {},
}: {
  lastDay?: number;
  recordsByDay?: Record<number, Partial<RossDailyRecordInput>>;
} = {}): RossFlockMetrics {
  const consumption: Record<number, readonly [RossDailyRecordInput["feedConsumed"], RossDailyRecordInput["waterConsumed"]]> = {
    0: [0, 0],
    1: [1, 2],
    2: [0.1, 0.26],
    3: [0.14, 0.28],
    4: [null, undefined],
    5: ["0.123456789", "0.234567891"],
  };
  const records: RossDailyRecordInput[] = Array.from(
    { length: lastDay + 1 },
    (_, day) => ({
      id: day + 1,
      flockId: 1,
      recordDate: new Date(Date.UTC(2026, 9, 1 + day)).toISOString(),
      dayNumber: day,
      mortality: 0,
      culls: 0,
      feedConsumed: (consumption[day] ?? [1, 2])[0],
      waterConsumed: (consumption[day] ?? [1, 2])[1],
      averageWeight: day === 0 ? 0.04 : day === 3 ? 0.102 : null,
      weightSamples: null,
      feedType: day <= 7 ? "starter" : day <= 14 ? "grower" : "finisher",
      temperature: 23.456,
      humidity: 55.678,
      ...recordsByDay[day],
    }),
  );
  const metrics = computeRossFlockMetrics({
    houseBreed: "ross_308",
    flock: {
      id: 1,
      placementDate: "2026-10-01",
      // Seven birds produce genuine repeating per-bird decimals, not rounded mocks.
      initialCount: 7,
      growingPeriod: 42,
      starterFromDay: 0,
      starterToDay: 7,
      growerFromDay: 8,
      growerToDay: 14,
      finisherFromDay: 15,
      finisherToDay: 56,
    },
    dailyRecords: records.reverse(),
    harvestLoads: { status: "available", records: [] },
    company: {
      timezone: "Africa/Johannesburg",
      now: new Date(Date.UTC(2026, 9, 1 + lastDay, 12)),
    },
  });
  if (!metrics) throw new Error("Pure Ross feed/water fixture unavailable");
  return metrics;
}

function render(metrics = fixture(), section: "daily" | "growth" = "daily") {
  return renderToStaticMarkup(
    <RossFlockPerformance
      section={section}
      metrics={metrics}
      commercialPlan={commercialPlan}
    />,
  );
}

// SSR visits a mocked LineChart before its descendants. Associate callbacks
// with their own chart, never with the first axis or tooltip on the page.
function chartGroups() {
  const groups: ChartNode[][] = [];
  for (const node of charts.nodes) {
    if (node.kind === "LineChart") groups.push([node]);
    else if (groups.length) groups[groups.length - 1].push(node);
  }
  return groups;
}

function dailyChart() {
  const matches = chartGroups().filter((group) =>
    group.some(
      (node) => node.kind === "Line" && node.props.dataKey === "actualFeedG",
    ),
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

function props(group: ChartNode[], kind: string, axisId?: "feed" | "water") {
  const matches = group.filter(
    (node) =>
      node.kind === kind &&
      (axisId === undefined || node.props.yAxisId === axisId),
  );
  expect(matches, `Expected one ${kind}${axisId ? ` (${axisId})` : ""}`).toHaveLength(1);
  return matches[0]!.props;
}

function callback(properties: Record<string, unknown>, name: string): Formatter {
  const value = properties[name];
  expect(value, `${name} must be supplied by the real component`).toBeTypeOf("function");
  return value as Formatter;
}

function dailyRows(group = dailyChart()) {
  return props(group, "LineChart").data as DailyChartRow[];
}

function lines(group = dailyChart()) {
  return group.filter((node) => node.kind === "Line").map((node) => node.props);
}

function text(html: string) {
  return html.replace(/<br\s*\/?\s*>/g, " / ").replace(/<[^>]*>/g, "").trim();
}

function tableRows(html: string, label = "Daily consumption records") {
  const start = html.indexOf(`aria-label="${label}"`);
  expect(start).toBeGreaterThanOrEqual(0);
  const table = html.slice(start, html.indexOf("</table>", start));
  const body = table.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/);
  expect(body, `Expected ${label} table body`).not.toBeNull();
  return Array.from(body![1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g), (row) =>
    Array.from(row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g), (cell) => text(cell[1])),
  );
}

beforeEach(() => {
  charts.nodes = [];
});

describe("Daily feed/water chart formatting (real component, offline SSR)", () => {
  it("formats both feed and water Y-axis ticks to two decimals for fractions, whole numbers, zero and negatives", () => {
    render();
    const group = dailyChart();
    const cases: [number, string][] = [
      [14.285714285714286, "14.29"],
      [37.142857142857146, "37.14"],
      [20, "20.00"],
      [0, "0.00"],
      [-12.3456789, "-12.35"],
      [1999.999, "2000.00"],
    ];
    for (const axisId of ["feed", "water"] as const) {
      const tick = callback(props(group, "YAxis", axisId), "tickFormatter");
      for (const [value, expected] of cases) {
        expect(tick(value)).toBe(expected);
        expect(tick(value)).toBe(formatRossNumber(value, 2));
      }
    }
  });

  it("uses N/A on both axes for missing, nonfinite and non-numeric values without coercing them to zero", () => {
    render();
    const group = dailyChart();
    for (const axisId of ["feed", "water"] as const) {
      const tick = callback(props(group, "YAxis", axisId), "tickFormatter");
      for (const value of [null, undefined, NaN, Infinity, -Infinity, "12.345", "", false, [12.345], { value: 12.345 }]) {
        expect(tick(value)).toBe("N/A");
      }
    }
  });

  it("formats real recorded feed and metered water tooltip values with two decimals", () => {
    render();
    const group = dailyChart();
    const tooltip = callback(props(group, "Tooltip"), "formatter");
    const rows = dailyRows(group);
    const expected = [
      ["0.00", "0.00"],
      ["142.86", "285.71"],
      ["14.29", "37.14"],
      ["20.00", "40.00"],
      ["N/A", "N/A"],
      ["17.64", "33.51"],
    ];
    expect(rows).toHaveLength(expected.length);
    for (const [index, row] of Array.from(rows.entries())) {
      for (const [position, key] of Array.from((["actualFeedG", "meteredWaterMl"] as const).entries())) {
        const line = lines(group).find((line) => line.dataKey === key)!;
        expect(tooltip(row[key], line.name, { dataKey: key, payload: row })).toBe(expected[index][position]);
      }
    }
  });

  it("pads zero and whole tooltip values and preserves signs for both recorded series", () => {
    render();
    const tooltip = callback(props(dailyChart(), "Tooltip"), "formatter");
    for (const key of ["actualFeedG", "meteredWaterMl"] as const) {
      for (const [value, expected] of [[0, "0.00"], [42, "42.00"], [-7, "-7.00"], [-12.3456789, "-12.35"], [123.456789, "123.46"]] as const) {
        expect(tooltip(value, key, { dataKey: key })).toBe(expected);
      }
    }
  });

  it("retains integer breeder feed tooltips and selects precision from item.dataKey, not the name or payload", () => {
    render();
    const group = dailyChart();
    const tooltip = callback(props(group, "Tooltip"), "formatter");
    const breeder = lines(group).find((line) => line.dataKey === "breederDailyFeedG")!;
    expect(dailyRows(group).map((row) => row.breederDailyFeedG)).toEqual([null, null, 16, 20, 24, 27]);
    for (const row of dailyRows(group)) {
      expect(tooltip(row.breederDailyFeedG, breeder.name, { dataKey: "breederDailyFeedG", payload: row })).toBe(formatRossNumber(row.breederDailyFeedG, 0));
    }
    for (const [value, expected] of [[0, "0"], [35, "35"], [35.6, "36"], [-7.6, "-8"]] as const) {
      expect(tooltip(value, "Metered water ml/bird/day", { dataKey: "breederDailyFeedG", payload: { meteredWaterMl: value } })).toBe(expected);
    }
    for (const key of ["actualFeedG", "meteredWaterMl"] as const) {
      expect(tooltip(35.6, breeder.name, { dataKey: key, payload: { breederDailyFeedG: 35.6 } })).toBe("35.60");
    }
  });

  it("uses N/A for invalid tooltip values in all three series, including numeric strings and arrays", () => {
    render();
    const group = dailyChart();
    const tooltip = callback(props(group, "Tooltip"), "formatter");
    for (const line of lines(group)) {
      for (const value of [null, undefined, NaN, Infinity, -Infinity, "12.345", "0", "", true, false, [12.345], { value: 12.345 }]) {
        expect(tooltip(value, line.name, { dataKey: line.dataKey })).toBe("N/A");
      }
    }
  });

  it("preserves age ordering, day tooltip labels, feed/water units and the three existing series", () => {
    const metrics = fixture({ lastDay: 12 });
    // Exercise the real component's sort as well as unsorted engine input;
    // lexicographic sorting would put Day 10 ahead of Day 2.
    metrics.dailyConsumption.reverse();
    const before = structuredClone(metrics);
    const html = render(metrics);
    const group = dailyChart();
    expect(dailyRows(group).map((row) => row.day)).toEqual(Array.from({ length: 13 }, (_, day) => day));
    expect(props(group, "XAxis")).toMatchObject({ dataKey: "day", label: { value: "Age (days)" } });
    expect(props(group, "YAxis", "feed").label).toMatchObject({ value: "Feed (g/bird/day)" });
    expect(props(group, "YAxis", "water")).toMatchObject({ orientation: "right", label: { value: "Water (ml/bird/day)" } });
    expect(lines(group).map(({ dataKey, yAxisId, name, connectNulls }) => ({ dataKey, yAxisId, name, connectNulls }))).toEqual([
      { dataKey: "actualFeedG", yAxisId: "feed", name: "Recorded feed g/bird/day", connectNulls: false },
      { dataKey: "breederDailyFeedG", yAxisId: "feed", name: "Breeder feed g/living bird/day", connectNulls: false },
      { dataKey: "meteredWaterMl", yAxisId: "water", name: "Metered water ml/bird/day", connectNulls: false },
    ]);
    const label = callback(props(group, "Tooltip"), "labelFormatter");
    for (const row of dailyRows(group)) {
      expect(label(row.day)).toBe(`Day ${row.day}`);
      expect(label(`Day ${row.day}`)).toBe(`Day ${row.day}`);
    }
    expect(tableRows(html).map((row) => row[0])).toEqual(Array.from({ length: 13 }, (_, day) => `2026-10-${String(day + 1).padStart(2, "0")} / Day ${day}`));
    expect(html).toContain("Daily feed &amp; water");
    expect(metrics).toEqual(before);
  });

  it("retains full raw chart precision and leaves input metrics unchanged after rendering and invoking callbacks", () => {
    const metrics = fixture();
    const before = structuredClone(metrics);
    render(metrics);
    const group = dailyChart();
    const rows = dailyRows(group);
    const expected = before.dailyConsumption.map((row) => ({
      day: row.day,
      actualFeedG: row.feedGPerBird.value,
      breederDailyFeedG: row.reference?.dailyFeedG ?? null,
      meteredWaterMl: row.meteredWaterMlPerBird.value,
    }));
    expect(rows).toEqual(expected);
    const tooltip = callback(props(group, "Tooltip"), "formatter");
    for (const day of [1, 2, 5]) {
      const row = rows.find((row) => row.day === day)!;
      for (const key of ["actualFeedG", "meteredWaterMl"] as const) {
        const value = row[key];
        expect(value).toBeTypeOf("number");
        expect(value).not.toBe(Number(formatRossNumber(value, 2)));
        const axisId = key === "actualFeedG" ? "feed" : "water";
        callback(props(group, "YAxis", axisId), "tickFormatter")(value);
        tooltip(value, key, { dataKey: key, payload: row });
      }
    }
    expect(rows).toEqual(expected);
    expect(metrics).toEqual(before);
  });

  it("keeps missing and invalid recorded quantities null, displays N/A, and distinguishes genuine zero observations", () => {
    const metrics = fixture({ recordsByDay: { 5: { feedConsumed: "invalid", waterConsumed: Infinity } } });
    const before = structuredClone(metrics);
    const html = render(metrics);
    const group = dailyChart();
    const rows = dailyRows(group);
    const tooltip = callback(props(group, "Tooltip"), "formatter");
    expect(rows[0]).toEqual({ day: 0, actualFeedG: 0, breederDailyFeedG: null, meteredWaterMl: 0 });
    for (const day of [4, 5]) {
      const row = rows.find((row) => row.day === day)!;
      for (const key of ["actualFeedG", "meteredWaterMl"] as const) {
        expect(row[key]).toBeNull();
        expect(tooltip(row[key], key, { dataKey: key, payload: row })).toBe("N/A");
      }
      expect(tableRows(html)[day][2]).toMatch(/^N\/A \/ N\/A/);
      expect(tableRows(html)[day][4]).toMatch(/^N\/A \/ N\/A/);
    }
    expect(tableRows(html)[0].slice(2, 5)).toEqual(["0.0 / 0.0", "N/A / N/A", "0.0 / 0.0"]);
    expect(metrics).toEqual(before);
  });

  it("keeps unpublished and unsupported breeder feed null instead of fabricating reference zeros", () => {
    const html = render(fixture({ lastDay: 57 }));
    const group = dailyChart();
    const tooltip = callback(props(group, "Tooltip"), "formatter");
    for (const day of [0, 1, 57]) {
      const row = dailyRows(group).find((row) => row.day === day)!;
      expect(row.breederDailyFeedG).toBeNull();
      expect(tooltip(row.breederDailyFeedG, "Breeder feed g/living bird/day", { dataKey: "breederDailyFeedG", payload: row })).toBe("N/A");
      expect(tableRows(html)[day][3]).toBe("N/A / N/A");
    }
    expect(dailyRows(group).find((row) => row.day === 57)!.actualFeedG).toBeTypeOf("number");
    expect(dailyRows(group).find((row) => row.day === 57)!.meteredWaterMl).toBeTypeOf("number");
  });

  it("leaves daily table feed/water rounding, breeder integers, ratios and environmental rounding unchanged", () => {
    const html = render();
    for (const heading of ["Date / age", "Remaining birds", "Feed kg / g per bird", "Objective feed g / deviation", "Water L / ml per bird", "Water:feed L/kg", "Temperature / humidity"]) {
      expect(html).toContain(heading);
    }
    const rows = tableRows(html);
    expect([rows[1], rows[2], rows[3], rows[5]]).toEqual([
      ["2026-10-02 / Day 1", "7", "1.0 / 142.9", "N/A / N/A", "2.0 / 285.7", "2.00", "23.5 °C / 55.7 %"],
      ["2026-10-03 / Day 2", "7", "0.1 / 14.3", "16 / -10.7 %", "0.3 / 37.1", "2.60", "23.5 °C / 55.7 %"],
      ["2026-10-04 / Day 3", "7", "0.1 / 20.0", "20 / 0.0 %", "0.3 / 40.0", "2.00", "23.5 °C / 55.7 %"],
      ["2026-10-06 / Day 5", "7", "0.1 / 17.6", "27 / -34.7 %", "0.2 / 33.5", "1.90", "23.5 °C / 55.7 %"],
    ]);
    expect(rows[0][5]).toMatch(/^N\/A/);
  });

  it("leaves existing measured-interval ADG chart and table two-decimal formatting unchanged alongside daily formatting", () => {
    const metrics = fixture();
    render(metrics);
    const html = render(metrics, "growth");
    const matches = chartGroups().filter((group) => group.some((node) => node.kind === "XAxis" && node.props.dataKey === "interval"));
    expect(matches).toHaveLength(1);
    const group = matches[0]!;
    const tick = callback(props(group, "YAxis"), "tickFormatter");
    const tooltip = callback(props(group, "Tooltip"), "formatter");
    const rows = props(group, "LineChart").data as (RossGrowthInterval & { interval: string })[];
    expect(lines(group).map((line) => line.dataKey)).toEqual(["adgG", "referenceAdgG"]);
    expect(rows.map(({ interval: _label, ...raw }) => raw)).toEqual(metrics.growth.intervals);
    expect(tick(42)).toBe("42.00");
    for (const [key, expected] of [["adgG", "20.67"], ["referenceAdgG", "19.33"]] as const) {
      expect(tick(rows[0][key])).toBe(expected);
      expect(tooltip(rows[0][key], key, { dataKey: key, payload: rows[0] })).toBe(expected);
      expect(tooltip(0, key, { dataKey: key })).toBe("0.00");
      expect(tooltip("12.345", key, { dataKey: key })).toBe("N/A");
    }
    expect(tableRows(html, "Measured growth intervals")).toEqual([["Day 0–3", "3", "20.67", "19.33"]]);
  });
});
