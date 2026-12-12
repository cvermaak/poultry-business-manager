import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { feedingMethodLabel, type FlockBoardTile } from "@shared/flock-operations-board";

const borders = { green: "border-t-4 border-t-green-600", amber: "border-t-4 border-t-amber-500", red: "border-t-4 border-t-red-600", neutral: "border-t-4 border-t-slate-400" };
const text = { green: "text-green-700 dark:text-green-400", amber: "text-amber-700 dark:text-amber-400", red: "text-red-700 dark:text-red-400", neutral: "text-muted-foreground" };
const bars = { green: "bg-green-600", amber: "bg-amber-500", red: "bg-red-600", neutral: "bg-slate-400" };
const quantity = (value: number | null) => value === null ? "—" : value.toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const title = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function FlockFeedTile({ tile, houseName }: { tile: FlockBoardTile; houseName: string }) {
  const current = tile.phases.find(phase => phase.phase === tile.currentPhase);
  const currentRange = current?.fromDay !== null && current?.toDay !== null && current ? `Day ${current.fromDay}–${current.toDay}` : "Phase range not configured";
  return <Card className={borders[tile.tone]} data-tone={tile.tone}>
    <CardHeader className="pb-3">
      <div className="flex items-start justify-between gap-2"><div><CardTitle className="text-lg">{houseName}</CardTitle><p className="text-sm text-muted-foreground">{tile.flock.flockNumber}</p></div><Badge variant="outline">{title(tile.flock.status)}</Badge></div>
      <div className="flex flex-wrap items-center justify-between gap-2"><strong>{tile.age === null ? "Age unavailable" : tile.age < 0 ? `Placement in ${-tile.age} day(s)` : `Day ${tile.age}`}</strong><Badge variant="secondary">{tile.currentPhase ? title(tile.currentPhase) : tile.flock.status === "planned" ? "Not started" : "Phase unavailable"}</Badge></div>
      {tile.currentPhase && <p className="text-xs text-muted-foreground">Configured phase: {currentRange}</p>}
      <div className="flex flex-wrap gap-2"><Badge variant="outline">{feedingMethodLabel(tile.flock.feedingMethod)}</Badge><span className={`text-xs font-semibold ${text[tile.tone]}`}>{tile.statusLabel}</span></div>
      <p className="text-xs text-muted-foreground">{tile.flock.initialCount.toLocaleString("en-ZA")} placed · Saved count: {tile.flock.currentCount.toLocaleString("en-ZA")}</p>
    </CardHeader>
    <CardContent className="space-y-3">
      <div className="overflow-x-auto"><table className="w-full text-xs"><caption className="sr-only">Phase feed quantities in kilograms; balance is allocation allowance, not silo inventory</caption><thead><tr className="text-muted-foreground"><th className="pb-2 text-left">Phase</th><th className="pb-2 text-right">Recorded / budget kg</th><th className="pb-2 text-right">Balance kg</th></tr></thead><tbody>{tile.phases.map(phase => <tr key={phase.phase} className={`border-t ${phase.phase === tile.currentPhase ? "bg-primary/5 font-semibold" : ""}`}>
        <td className="py-2 pr-2">{title(phase.phase)}{phase.phase === tile.currentPhase && <span className="block text-[10px] text-primary">NOW</span>}<span className="block text-[10px] font-normal text-muted-foreground">{phase.allocationKgPerBird === null ? "Allocation not set" : `${phase.allocationKgPerBird.toFixed(3)} kg/bird`}</span></td>
        <td className="py-2 text-right tabular-nums">{phase.consumedKg === null ? phase.started ? "Unavailable" : "Not started" : quantity(phase.consumedKg)} / {quantity(phase.budgetKg)}{phase.basis === "estimated" && <span className="block font-normal text-amber-700">Estimated</span>}{phase.basis === "unmeasured" && <span className="block font-normal text-muted-foreground">Incomplete / unmeasured</span>}{phase.basis === "unspecified" && <span className="block font-normal text-muted-foreground">Legacy basis unspecified</span>}</td>
        <td className={`py-2 pl-2 text-right tabular-nums ${phase.balanceKg !== null && phase.balanceKg < 0 ? "text-red-700" : ""}`}>{phase.balanceKg !== null && phase.balanceKg < 0 ? `Over ${quantity(-phase.balanceKg)}` : quantity(phase.balanceKg)}</td>
      </tr>)}</tbody></table></div>
      {current?.percent !== null && current?.percent !== undefined && <div><p className="mb-1 text-xs text-muted-foreground">{current.basis === "estimated" ? "Estimated: " : tile.issues.length ? "Recorded subtotal: " : ""}{current.percent.toFixed(2)}% of current-phase budget</p><div className="h-2 overflow-hidden rounded bg-muted" aria-label="Current-phase feed budget progress"><div className={`h-full ${bars[tile.tone]}`} style={{ width: `${Math.min(100, Math.max(0, current.percent))}%` }} /></div></div>}
      <p className="text-xs text-muted-foreground">Latest quantified feed: {tile.latestRecordDate ?? "No quantified records"}</p>
      {tile.issues.length > 0 && <details className="rounded border border-amber-200 bg-amber-50/30 p-2 text-xs"><summary className="cursor-pointer font-medium text-amber-800 dark:text-amber-400">{tile.issues.length} record warning(s) — review</summary><ul className="mt-2 list-disc space-y-1 pl-4">{tile.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>{tile.missingDates.length > 0 && <p className="mt-2">Missing quantified dates: {tile.missingDates.slice(0, 5).join(", ")}{tile.missingDates.length > 5 ? "…" : ""}</p>}</details>}
      <a className="block border-t pt-2 text-sm text-primary underline-offset-4 hover:underline" href={`/flocks/${tile.flock.id}?tab=daily`}>Open flock &amp; daily records →</a>
    </CardContent>
  </Card>;
}
