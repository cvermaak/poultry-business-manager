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
type IntervalRow = RossGrowthInterval & { interval: string };
type Formatter = (value: unknown, ...args: unknown[]) => unknown;

function fixture(
  weighings: readonly (readonly [day: number, weightKg: number])[] = [
    [0, 0.04],
    [7, 0.2],
    [14, 0.5],
  ],
): RossFlockMetrics {
  const lastDay = Math.max(...weighings.map(([day]) => day));
  const weights = new Map(weighings);
  const records: RossDailyRecordInput[] = Array.from(
    { length: lastDay + 1 },
    (_, day) => ({
      id: day + 1,
      flockId: 1,
      recordDate: new Date(Date.UTC(2026, 9, 1 + day)).toISOString(),
      dayNumber: day,
      mortality: 0,
      culls: 0,
      feedConsumed: day === 0 ? 0 : 10,
      waterConsumed: day === 0 ? 0 : 17,
      averageWeight: weights.get(day) ?? null,
      weightSamples: null,
      feedType: day <= 7 ? "starter" : day <= 14 ? "grower" : "finisher",
      temperature: 23,
      humidity: 55,
    }),
  );
  const metrics = computeRossFlockMetrics({
    houseBreed: "ross_308",
    flock: {
      id: 1,
      placementDate: "2026-10-01",
      initialCount: 1000,
      growingPeriod: 42,
      starterFromDay: 0,
      starterToDay: 7,
      growerFromDay: 8,
      growerToDay: 14,
      finisherFromDay: 15,
      finisherToDay: 56,
    },
    // Deliberately unsorted source records remain valid dated observations.
    dailyRecords: records.reverse(),
    harvestLoads: { status: "available", records: [] },
    company: {
      timezone: "Africa/Johannesburg",
      now: new Date(Date.UTC(2026, 9, 1 + lastDay, 12)),
    },
  });
  if (!metrics) throw new Error("Pure Ross ADG fixture unavailable");
  return metrics;
}

function render(metrics = fixture(), section: "growth" | "daily" = "growth") {
  return renderToStaticMarkup(
    <RossFlockPerformance
      section={section}
      metrics={metrics}
      commercialPlan={commercialPlan}
    />,
  );
}

// SSR visits each mocked LineChart before its descendants. Keep axes and
// tooltips with their own chart rather than finding the first axis on the page.
function chartGroups() {
  const groups: ChartNode[][] = [];
  for (const node of charts.nodes) {
    if (node.kind === "LineChart") groups.push([node]);
    else if (groups.length) groups[groups.length - 1].push(node);
  }
  return groups;
}

function measuredChart() {
  const matches = chartGroups().filter((group) =>
    group.some(
      (node) => node.kind === "XAxis" && node.props.dataKey === "interval",
    ),
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

function props(group: ChartNode[], kind: string) {
  const matches = group.filter((node) => node.kind === kind);
  expect(matches, `Expected one ${kind} in this chart`).toHaveLength(1);
  return matches[0]!.props;
}

function callback(group: ChartNode[], kind: string, prop: string): Formatter {
  const value = props(group, kind)[prop];
  expect(value, `${kind}.${prop} must be supplied by the real component`).toBeTypeOf(
    "function",
  );
  return value as Formatter;
}

function series(group: ChartNode[]) {
  const lines = group.filter((node) => node.kind === "Line");
  expect(lines.map((node) => node.props.dataKey)).toEqual([
    "adgG",
    "referenceAdgG",
  ]);
  return lines.map((node) => node.props);
}

function intervalRows(group: ChartNode[]) {
  return props(group, "LineChart").data as IntervalRow[];
}

function intervalCard(html: string) {
  const start = html.indexOf("Measured-interval ADG");
  const end = html.indexOf("Phase feed-to-gain ratios", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end);
}

function tableRows(card: string) {
  const start = card.indexOf('aria-label="Measured growth intervals"');
  expect(start).toBeGreaterThanOrEqual(0);
  const table = card.slice(start, card.indexOf("</table>", start));
  const body = table.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/);
  expect(body, "Expected the measured-interval table body").not.toBeNull();
  return Array.from(body![1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g), (row) =>
    Array.from(row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g), (cell) =>
      cell[1].replace(/<[^>]*>/g, "").trim(),
    ),
  );
}

beforeEach(() => {
  charts.nodes = [];
});

describe("Measured-interval ADG display formatting (real component, offline SSR)", () => {
  it("formats Y-axis ticks to exactly two decimals for fractions, integers, zero and negatives", () => {
    render();
    const tick = callback(measuredChart(), "YAxis", "tickFormatter");
    const cases: [number, string][] = [
      [22.857142857142858, "22.86"],
      [42, "42.00"],
      [0, "0.00"],
      [-7, "-7.00"],
      [-12.3456789, "-12.35"],
      [1.234567890123, "1.23"],
      [1999.999, "2000.00"],
    ];
    for (const [value, expected] of cases) {
      expect(tick(value)).toBe(expected);
      expect(tick(value)).toBe(formatRossNumber(value, 2));
    }
    expect(props(measuredChart(), "YAxis").label).toMatchObject({
      value: "ADG (g/day)",
    });
  });

  it("uses N/A rather than zero or non-finite text for unavailable Y-axis values", () => {
    render();
    const tick = callback(measuredChart(), "YAxis", "tickFormatter");
    for (const value of [null, undefined, NaN, Infinity, -Infinity]) {
      expect(tick(value)).toBe("N/A");
      expect(tick(value)).toBe(formatRossNumber(value, 2));
    }
  });

  it("formats actual observed and objective tooltip series values to two decimals", () => {
    render();
    const group = measuredChart();
    const tooltip = callback(group, "Tooltip", "formatter");
    const rows = intervalRows(group);
    const expected = [
      { adgG: "22.86", referenceAdgG: "24.14" },
      { adgG: "42.86", referenceAdgG: "45.71" },
    ];
    expect(rows).toHaveLength(expected.length);
    for (const [index, row] of Array.from(rows.entries())) {
      for (const line of series(group)) {
        const key = line.dataKey as "adgG" | "referenceAdgG";
        expect(
          tooltip(row[key], line.name, { dataKey: key, payload: row }),
        ).toBe(expected[index][key]);
      }
    }
  });

  it("pads both tooltip series at zero and integers, preserves signs, and rejects invalid payload values", () => {
    render();
    const group = measuredChart();
    const tooltip = callback(group, "Tooltip", "formatter");
    const valid: [number, string][] = [
      [0, "0.00"],
      [18, "18.00"],
      [-10, "-10.00"],
      [-12.345678901, "-12.35"],
      [123.4567890123, "123.46"],
    ];
    const invalid: unknown[] = [
      null,
      undefined,
      NaN,
      Infinity,
      -Infinity,
      "12.345",
      "",
      false,
      [12.345],
      { value: 12.345 },
    ];
    for (const line of series(group)) {
      for (const [value, expected] of valid) {
        expect(tooltip(value, line.name, { dataKey: line.dataKey })).toBe(
          expected,
        );
      }
      for (const value of invalid) {
        expect(tooltip(value, line.name, { dataKey: line.dataKey })).toBe("N/A");
      }
    }
  });

  it("renders observed and same-interval objective table fractions with exactly two decimals", () => {
    const card = intervalCard(render());
    expect(card).toContain("Observed g/day");
    expect(card).toContain("Objective g/day");
    expect(tableRows(card)).toEqual([
      ["Day 0–7", "7", "22.86", "24.14"],
      ["Day 7–14", "7", "42.86", "45.71"],
    ]);
  });

  it("renders zero, negative gain and whole-number gains with trailing zeros in the table", () => {
    // Every weight stays positive and valid; falling weights yield real negative ADG.
    const metrics = fixture([
      [0, 0.5],
      [1, 0.5],
      [2, 0.49],
      [3, 0.53],
    ]);
    expect(tableRows(intervalCard(render(metrics)))).toEqual([
      ["Day 0–1", "1", "0.00", "18.00"],
      ["Day 1–2", "1", "-10.00", "19.00"],
      ["Day 2–3", "1", "40.00", "21.00"],
    ]);
  });

  it("keeps an unsupported objective null in chart data and N/A in its table cell", () => {
    // Day 57 is measured but outside the published Day 0–56 reference range.
    const metrics = fixture([
      [56, 4.318],
      [57, 4.4],
    ]);
    const html = render(metrics);
    expect(intervalRows(measuredChart())[0].referenceAdgG).toBeNull();
    expect(tableRows(intervalCard(html))).toEqual([
      ["Day 56–57", "1", "82.00", "N/A"],
    ]);
  });

  it("retains full-precision numeric chart data and leaves the input metrics untouched", () => {
    const metrics = fixture();
    const before = structuredClone(metrics);
    render(metrics);
    const group = measuredChart();
    const rows = intervalRows(group);
    expect(rows.map(({ interval: _label, ...raw }) => raw)).toEqual(
      before.growth.intervals,
    );
    const tick = callback(group, "YAxis", "tickFormatter");
    const tooltip = callback(group, "Tooltip", "formatter");
    for (const [index, row] of Array.from(rows.entries())) {
      for (const key of ["adgG", "referenceAdgG"] as const) {
        const value = row[key];
        expect(value).toBeTypeOf("number");
        expect(value).toBe(before.growth.intervals[index][key]);
        expect(value).not.toBe(Number(formatRossNumber(value, 2)));
        tick(value);
        tooltip(value, key, { dataKey: key, payload: row });
      }
    }
    expect(rows.map(({ interval: _label, ...raw }) => raw)).toEqual(
      before.growth.intervals,
    );
    expect(metrics).toEqual(before);
  });

  it("preserves chronological, nonuniform interval labels and elapsed days in chart, tooltip and table", () => {
    const html = render(
      fixture([
        [0, 0.04],
        [3, 0.102],
        [10, 0.33],
      ]),
    );
    const group = measuredChart();
    const rows = intervalRows(group);
    expect(rows.map((row) => row.interval)).toEqual(["Day 0–3", "Day 3–10"]);
    expect(rows.map((row) => row.days)).toEqual([3, 7]);
    expect(props(group, "XAxis").dataKey).toBe("interval");
    expect(props(group, "XAxis").label).toMatchObject({
      value: "Age interval (days)",
    });
    const label = callback(group, "Tooltip", "labelFormatter");
    for (const row of rows) expect(label(row.interval)).toBe(row.interval);
    expect(tableRows(intervalCard(html)).map((row) => row.slice(0, 2))).toEqual([
      ["Day 0–3", "3"],
      ["Day 3–10", "7"],
    ]);
  });

  it("does not apply the ADG tick or value formatters to non-daily weight or published reference charts", () => {
    const metrics = fixture();
    render(metrics);
    const adg = measuredChart();
    // Daily consumption intentionally allows its own feed/water formatting,
    // covered separately by ross-feed-water-format.test.tsx, not the ADG guard.
    render(metrics, "daily");
    const others = chartGroups().filter(
      (group) =>
        group[0] !== adg[0] &&
        !group.some(
          (node) => node.kind === "Line" && node.props.dataKey === "actualFeedG",
        ),
    );
    expect(
      others.map((group) =>
        group
          .filter((node) => node.kind === "Line")
          .map((node) => node.props.dataKey),
      ),
    ).toEqual([
      ["breederWeightKg", "actualWeightKg"],
      ["dailyFeedG"],
      ["cumulativeFeedKg"],
      ["referenceFcr"],
    ]);
    for (const group of others) {
      const axes = group.filter((node) => node.kind === "YAxis");
      expect(axes.length).toBeGreaterThan(0);
      for (const axis of axes) expect(axis.props.tickFormatter).toBeUndefined();
      expect(props(group, "Tooltip").formatter).toBeUndefined();
    }
  });
});
