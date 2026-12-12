import { getFlockPlacementDate } from "./flock-placement";
import { isProductionDate, productionDayDifference } from "./production-report-dates";

export const FEED_PHASES = ["starter", "grower", "finisher"] as const;
export type FeedPhase = typeof FEED_PHASES[number];
export type FeedingMethod = "bags" | "silos" | "mixed";
export type FeedSource = "bags" | "silo_a" | "silo_b";
export type BoardTone = "green" | "amber" | "red" | "neutral";
export type BoardFlock = {
  id: number; flockNumber: string; houseId: number; status: string;
  placementDate: Date | string; initialCount: number; currentCount: number;
  feedingMethod?: FeedingMethod | null;
  starterFromDay?: number | null; starterToDay?: number | null;
  growerFromDay?: number | null; growerToDay?: number | null;
  finisherFromDay?: number | null; finisherToDay?: number | null;
  starterAllocationKgPerBird?: string | number | null;
  growerAllocationKgPerBird?: string | number | null;
  finisherAllocationKgPerBird?: string | number | null;
};
export type BoardFeedRecord = {
  id: number; flockId: number; recordDate: Date | string; dayNumber: number;
  feedType?: string | null; feedConsumed?: string | number | null;
  feedSources?: unknown;
  feedMeasurement?: "recorded" | "estimated" | "unmeasured" | null;
};
export type PhaseAllowance = {
  phase: FeedPhase; fromDay: number | null; toDay: number | null;
  allocationKgPerBird: number | null; budgetKg: number | null;
  consumedKg: number | null; balanceKg: number | null; percent: number | null;
  started: boolean; recordCount: number; unmeasuredCount: number;
  basis: "recorded" | "estimated" | "unspecified" | "unmeasured" | "none";
};
export type FlockBoardTile = {
  flock: BoardFlock; age: number | null; currentPhase: FeedPhase | null;
  phases: PhaseAllowance[]; tone: BoardTone; statusLabel: string;
  issues: string[]; latestRecordDate: string | null; missingDates: string[];
};
const UNIT = BigInt(1_000_000);
/** Stored kg decimals are parsed exactly; threshold decisions never use rounded display values. */
function kgUnits(value: unknown): bigint | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const text = String(value).trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const fractional = (match[2] ?? "").replace(/0+$/, "");
  if (fractional.length > 6) return null;
  return BigInt(match[1]) * UNIT + BigInt(fractional.padEnd(6, "0") || "0");
}
const kg = (units: bigint | null): number | null => units === null ? null : Number(units) / Number(UNIT);
function day(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function range(flock: BoardFlock, phase: FeedPhase) {
  const from = day(flock[`${phase}FromDay`]);
  const to = day(flock[`${phase}ToDay`]);
  return { from, to, valid: from !== null && to !== null && from <= to };
}
function phaseAt(flock: BoardFlock, age: number): FeedPhase | null {
  const matches = FEED_PHASES.filter(phase => {
    const r = range(flock, phase);
    return r.valid && age >= r.from! && age <= r.to!;
  });
  return matches.length === 1 ? matches[0] : null;
}
function dateKey(value: Date | string): string | null {
  try { return getFlockPlacementDate(value); } catch { return null; }
}
export function feedingMethodLabel(method?: FeedingMethod | null): string {
  return method === "bags" ? "Bags" : method === "silos" ? "House silos" : method === "mixed" ? "Mixed" : "Not specified";
}
export function feedSourcesLabel(value: unknown): string {
  if (!Array.isArray(value) || !value.length) return "Source not specified";
  const labels: Record<string, string> = { bags: "Bags", silo_a: "Silo A", silo_b: "Silo B" };
  if (value.some(item => typeof item !== "string" || !labels[item])) return "Source not specified";
  return Array.from(new Set(value as string[])).map(item => labels[item]).join(" + ");
}

export function buildFlockBoardTile(flock: BoardFlock, records: readonly BoardFeedRecord[], today: string): FlockBoardTile {
  if (!isProductionDate(today)) throw new Error("Invalid board calendar date.");
  const issues: string[] = [];
  const addIssue = (issue: string) => { if (!issues.includes(issue)) issues.push(issue); };
  const placement = dateKey(flock.placementDate);
  const age = placement === null ? null : productionDayDifference(placement, today);
  if (age === null) addIssue("Placement date invalid");
  const currentPhase = age !== null && age >= 0 && flock.status !== "planned" ? phaseAt(flock, age) : null;
  if (age !== null && age >= 0 && flock.status !== "planned" && !currentPhase) addIssue("No unique configured phase for today's age");
  const sums: Record<FeedPhase, bigint> = { starter: BigInt(0), grower: BigInt(0), finisher: BigInt(0) };
  const counts: Record<FeedPhase, number> = { starter: 0, grower: 0, finisher: 0 };
  const unmeasured: Record<FeedPhase, number> = { starter: 0, grower: 0, finisher: 0 };
  const estimated = new Set<FeedPhase>();
  const unspecified = new Set<FeedPhase>();
  const seenDates = new Set<string>();
  let latestRecordDate: string | null = null;
  const sorted = records.filter(record => record.flockId === flock.id).slice().sort((a, b) => {
    const left = dateKey(a.recordDate) ?? ""; const right = dateKey(b.recordDate) ?? "";
    return left.localeCompare(right) || a.id - b.id;
  });
  for (const record of sorted) {
    const key = dateKey(record.recordDate);
    if (!key || !placement) { addIssue("Invalid feed-record date"); continue; }
    const actualAge = productionDayDifference(placement, key);
    if (actualAge < 0 || key > today) { addIssue("Feed record outside placement-to-today period"); continue; }
    if (record.dayNumber !== actualAge) addIssue("Recorded day does not match its date");
    const phase = FEED_PHASES.find(item => item === record.feedType);
    if (!phase) { addIssue("Feed type missing or invalid"); continue; }
    if (phaseAt(flock, actualAge) !== phase) addIssue("Recorded feed type differs from configured phase/day");
    const amount = kgUnits(record.feedConsumed);
    if (record.feedMeasurement === "unmeasured") {
      unmeasured[phase]++; addIssue("Consumption not measured on one or more days");
      continue;
    }
    if (amount === null) { addIssue("Feed quantity missing or invalid"); continue; }
    if (seenDates.has(key)) addIssue("Multiple daily feed records on the same date—review totals");
    seenDates.add(key);
    if (latestRecordDate === null || key > latestRecordDate) latestRecordDate = key;
    sums[phase] += amount; counts[phase]++;
    if (record.feedMeasurement === "estimated") estimated.add(phase);
    else if (record.feedMeasurement == null) { unspecified.add(phase); addIssue("Legacy feed records: measurement basis not specified"); }
    if (!Array.isArray(record.feedSources) || record.feedSources.length === 0) addIssue("Feed source not specified on one or more records");
  }
  const missingDates: string[] = [];
  // Yesterday is the last full day; today's unfinished record is never automatically overdue.
  if (placement && age !== null && age > 0 && flock.status !== "planned") {
    // A bounded day loop prevents malformed historical placements from freezing the board.
    const totalDays = Math.min(age, 3660);
    for (let offset = 0; offset < totalDays; offset++) {
      const date = new Date(`${placement}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + offset);
      const key = date.toISOString().slice(0, 10);
      if (!seenDates.has(key)) missingDates.push(key);
    }
    if (age > totalDays) addIssue("Historical record gap range exceeds board display limit");
    if (missingDates.length) addIssue(`${missingDates.length} day(s) without quantified feed records through yesterday`);
  }
  if (estimated.size) addIssue("Includes estimated feed consumption");
  const placementCount = Number.isSafeInteger(flock.initialCount) && flock.initialCount > 0 ? BigInt(flock.initialCount) : null;
  if (placementCount === null) addIssue("Initial placement count invalid");
  const phases = FEED_PHASES.map((phase): PhaseAllowance => {
    const r = range(flock, phase);
    const allocation = kgUnits(flock[`${phase}AllocationKgPerBird`]);
    const budget = allocation !== null && allocation > BigInt(0) && placementCount !== null ? allocation * placementCount : null;
    const consumed = counts[phase] > 0 ? sums[phase] : null;
    const canCalculateRatio = budget !== null && consumed !== null && unmeasured[phase] === 0;
    return {
      phase, fromDay: r.from, toDay: r.to, allocationKgPerBird: kg(allocation), budgetKg: kg(budget),
      consumedKg: kg(consumed), balanceKg: budget !== null && consumed !== null ? kg(budget - consumed) : null,
      percent: canCalculateRatio ? Number(consumed * BigInt(10_000) / budget) / 100 : null,
      started: counts[phase] > 0 || unmeasured[phase] > 0 || (age !== null && r.valid && age >= r.from! && flock.status !== "planned"),
      recordCount: counts[phase], unmeasuredCount: unmeasured[phase],
      basis: unmeasured[phase] > 0 ? "unmeasured" : estimated.has(phase) ? "estimated" : unspecified.has(phase) ? "unspecified" : counts[phase] > 0 ? "recorded" : "none",
    };
  });
  let tone: BoardTone = "neutral";
  let statusLabel = flock.status === "planned" || (age !== null && age < 0) ? "Not started" : "Consumption status unavailable";
  if (currentPhase) {
    const current = phases.find(item => item.phase === currentPhase)!;
    const allocation = kgUnits(flock[`${currentPhase}AllocationKgPerBird`]);
    const budget = allocation !== null && allocation > BigInt(0) && placementCount !== null ? allocation * placementCount : null;
    if (budget === null) { addIssue("Current-phase allocation missing or invalid"); statusLabel = "Budget not configured"; }
    else if (current.recordCount === 0 || current.unmeasuredCount > 0) statusLabel = current.unmeasuredCount > 0 ? "Consumption not measured / incomplete" : "No current-phase feed records";
    else if (sums[currentPhase] * BigInt(100) >= budget * BigInt(100)) { tone = "red"; statusLabel = sums[currentPhase] === budget ? "Current-phase budget reached" : "Current-phase budget exceeded"; }
    else if (sums[currentPhase] * BigInt(100) >= budget * BigInt(90)) { tone = "amber"; statusLabel = "Nearing current-phase budget"; }
    else if (issues.length) { tone = "amber"; statusLabel = "Review feed records"; }
    else { tone = "green"; statusLabel = "Within current-phase budget"; }
  }
  if (["completed", "cancelled"].includes(flock.status)) { tone = "neutral"; statusLabel = "Closed flock—historical feed totals"; }
  return { flock, age, currentPhase, phases, tone, statusLabel, issues, latestRecordDate, missingDates };
}

export type BoardReminder = { id: number; dueDate: Date | string; status: string };
export function groupBoardReminders<T extends BoardReminder>(reminders: readonly T[], today: string) {
  if (!isProductionDate(today)) throw new Error("Invalid reminder calendar date.");
  const groups: Record<"overdue" | "today" | "upcoming" | "invalid", T[]> = { overdue: [], today: [], upcoming: [], invalid: [] };
  const sorted = reminders.filter(item => item.status === "pending").slice().sort((a, b) => (dateKey(a.dueDate) ?? "").localeCompare(dateKey(b.dueDate) ?? "") || a.id - b.id);
  for (const reminder of sorted) {
    const date = dateKey(reminder.dueDate);
    groups[date === null ? "invalid" : date < today ? "overdue" : date === today ? "today" : "upcoming"].push(reminder);
  }
  return groups;
}
