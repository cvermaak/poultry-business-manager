import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RossFlockMetrics } from "@shared/ross-flock-metrics";

const charts = vi.hoisted(() => ({ nodes: [] as { kind: string; props: Record<string, unknown> }[] }));
vi.mock("recharts", async () => {
  const React = await import("react");
  return Object.fromEntries(["ResponsiveContainer", "LineChart", "Line", "XAxis", "YAxis", "CartesianGrid", "Tooltip", "ReferenceDot", "Legend"].map(kind => [kind,
    ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) => {
      charts.nodes.push({ kind, props });
      return React.createElement("div", { "data-chart-mock": kind }, children);
    },
  ]));
});
import { RossFlockPerformance } from "@/components/RossFlockPerformance";
import { computeRossFlockMetrics } from "@shared/ross-flock-metrics";
import { buildRossChartRows } from "./ross-flock-display";

function fixture(weighings: readonly (readonly [number, number])[] = [[0, 0.033], [7, 0.202]], companyDay = 14): RossFlockMetrics {
  const date = (day: number) => new Date(Date.UTC(2026, 9, 1 + day)).toISOString();
  const weights = new Map(weighings);
  const lastDay = Math.max(companyDay, ...weighings.map(([day]) => day));
  const metrics = computeRossFlockMetrics({
    houseBreed: "ross_308",
    flock: { id: 1, placementDate: "2026-10-01", initialCount: 1000, growingPeriod: 42,
      starterFromDay: 0, starterToDay: 10, growerFromDay: 11, growerToDay: 24, finisherFromDay: 25, finisherToDay: 42 },
    dailyRecords: Array.from({ length: lastDay + 1 }, (_, day) => ({
      flockId: 1, recordDate: date(day), dayNumber: day, mortality: 0, culls: 0,
      averageWeight: weights.get(day) ?? null, feedConsumed: day === 0 ? 0 : 10,
      waterConsumed: day === 0 ? 0 : 17, feedType: day <= 10 ? "starter" : day <= 24 ? "grower" : "finisher",
    })).reverse(),
    harvestLoads: { status: "available", records: [] },
    company: { timezone: "Africa/Johannesburg", now: new Date(Date.UTC(2026, 9, 1 + lastDay, 12)) },
  });
  if (!metrics) throw new Error("Ross fixture unavailable");
  return metrics;
}
function render(metrics = fixture(), section: "growth" | "summary" | "daily" | "readiness" = "growth") {
  return renderToStaticMarkup(<RossFlockPerformance metrics={metrics} section={section}
    commercialPlan={{ targetCatchingWeight: "1.900", targetDeliveredWeight: "1.800", growingPeriod: 42 }} />);
}
function card(html: string) {
  const start = html.indexOf('data-ross-growth-status=""');
  expect(start).toBeGreaterThanOrEqual(0);
  const end = html.indexOf("Observed ADG", start);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end).replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
}
beforeEach(() => { charts.nodes = []; });

describe("Separate measured progression and same-age weight status", () => {
  it("shows light chicks on progression track while below the absolute Ross objective", () => {
    const text = card(render());
    expect(text).toContain("Growth since placement: On track");
    expect(text).toContain("Weight vs Ross objective: 5.16% below");
    expect(text).toContain("Gain vs same-interval objective: 0.00 %");
    expect(text).not.toContain("Growth: Behind objective");
    expect(text).not.toContain("Critical");
  });
  it("shows heavy chicks below progression track even when above same-age weight", () => {
    const text = card(render(fixture([[0, 0.055], [1, 0.070]])));
    expect(text).toContain("Growth since placement: Below track");
    expect(text).toMatch(/Weight vs Ross objective: [\d.]+% above/);
  });
  it("shows above-track gains independently of starting below the placement objective", () => {
    expect(card(render(fixture([[0, 0.033], [7, 0.220]])))).toContain("Growth since placement: Above track");
  });
  it("uses first-weighing labels and exactly those reference ages when Day0 was not recorded", () => {
    const text = card(render(fixture([[7, 0.200], [14, 0.520]])));
    expect(text).toContain("Growth since first weighing: On track");
    expect(text).toContain("Based on measured weights: Day 7 → Day 14");
    expect(text).not.toContain("Growth since placement");
    expect(text).not.toContain("Day 0 →");
  });
  it("shows measured endpoint dates/ages rather than treating the latest company age as a weighing", () => {
    const text = card(render(fixture([[0, 0.033], [7, 0.202]], 28)));
    expect(text).toContain("Based on measured weights: Day 0 → Day 7");
    expect(text).toContain("2026-10-01 → 2026-10-08");
    expect(text).toContain("Day 7 · 2026-10-08");
    expect(text).not.toContain("Day 28");
  });
  it("keeps progression N/A with one weighing but retains its independent weight comparison", () => {
    const text = card(render(fixture([[0, 0.033]])));
    expect(text).toContain("Growth since placement: N/A");
    expect(text).toContain("Weight vs Ross objective: 25.00% below");
    expect(text).toMatch(/two|2/i);
    expect(text).toContain("Based on measured weights: N/A");
  });
  it("shows N/A for no measurements without inventing zero-weight or placement observations", () => {
    const text = card(render(fixture([])));
    expect(text).toContain("Growth since placement: N/A");
    expect(text).toContain("Weight vs Ross objective: N/A");
    expect(text).not.toContain("0.00% below");
    expect(text).not.toContain("On track");
  });
  it("does not fall back to an earlier supported age when the latest weighing is beyond Day56", () => {
    const text = card(render(fixture([[0, 0.033], [7, 0.202], [57, 4.400]], 57)));
    expect(text).toContain("Growth since placement: N/A");
    expect(text).toContain("Based on measured weights: Day 0 → Day 57");
    expect(text).toContain("Weight vs Ross objective: N/A");
  });
  it("discloses inclusive progression bands as application policy and removes legacy absolute-weight grading from methods", () => {
    const html = render();
    const methods = html.slice(html.indexOf('data-ross-methodology=""'));
    expect(methods).toContain("Application planning policy (not a breeder standard)");
    expect(methods).toMatch(/gain/i);
    expect(methods).not.toContain("critical ≤ −10%");
    expect(methods).not.toContain("ahead ≥ +5%");
  });
  it("preserves all existing metrics and exact Ross curve, measured dots and commercial goal", () => {
    const metrics = fixture();
    const before = structuredClone(metrics);
    render(metrics);
    const weightChart = charts.nodes.find(node => node.kind === "LineChart" && Array.isArray(node.props.data)
      && (node.props.data as Record<string, unknown>[]).some(row => Object.hasOwn(row, "breederWeightKg")));
    expect(weightChart?.props.data).toEqual(buildRossChartRows(before.growth.samples, 42));
    const weightLines = charts.nodes.filter(node => node.kind === "Line" && ["breederWeightKg", "actualWeightKg"].includes(String(node.props.dataKey)));
    expect(weightLines).toHaveLength(2);
    const goal = charts.nodes.find(node => node.kind === "ReferenceDot");
    expect(goal?.props).toMatchObject({ x: 42, y: 1.9 });
    expect(metrics).toEqual(before);
  });
  it("does not add or change the growth status on unrelated summary/daily/readiness sections", () => {
    const metrics = fixture();
    for (const section of ["summary", "daily", "readiness"] as const) {
      expect(render(metrics, section)).not.toContain("data-ross-growth-status");
    }
  });
});
