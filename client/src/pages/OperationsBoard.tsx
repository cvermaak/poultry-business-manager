import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { FlockFeedTile } from "@/components/FlockFeedTile";
import { trpc } from "@/lib/trpc";
import { buildFlockBoardTile, groupBoardReminders } from "@shared/flock-operations-board";
import { getFlockPlacementDate } from "@shared/flock-placement";
import { productionToday } from "@shared/production-report-dates";
import { useState } from "react";
import { toast } from "sonner";

export default function OperationsBoard() {
  const { user, loading } = useAuth({ redirectOnUnauthenticated: true, redirectPath: "/login" });
  const [includeClosed, setIncludeClosed] = useState(false);
  const [houseId, setHouseId] = useState<number | undefined>();
  const [action, setAction] = useState<{ id: number; title: string; status: "completed" | "dismissed" } | null>(null);
  const [notes, setNotes] = useState("");
  const utils = trpc.useUtils();
  const enabled = !loading && !!user;
  const query = trpc.operationsBoard.get.useQuery({ includeClosed, houseId }, {
    enabled, retry: false, refetchInterval: 30_000, refetchIntervalInBackground: true, refetchOnWindowFocus: true,
  });
  const reminders = trpc.reminders.listAll.useQuery(undefined, {
    enabled, retry: false, refetchInterval: 30_000, refetchIntervalInBackground: true, refetchOnWindowFocus: true,
  });
  const update = trpc.reminders.updateStatus.useMutation({
    onSuccess: () => {
      utils.reminders.listAll.invalidate(); utils.reminders.list.invalidate();
      utils.reminders.getToday.invalidate(); utils.reminders.getUpcoming.invalidate();
      utils.reminders.getCompletedHistory.invalidate();
      setAction(null); setNotes(""); toast.success("Reminder updated");
    },
    onError: error => toast.error(`Reminder was not updated: ${error.message}`),
  });
  if (loading) return <main className="p-6">Checking signed-in access…</main>;
  if (!user) return <main className="p-6"><a href="/login">Sign in to view the operations board</a></main>;
  const timezone = query.data?.timezone ?? "Africa/Johannesburg";
  const today = productionToday(timezone);
  const houses = new Map((query.data?.houses ?? []).map(house => [house.id, house.name]));
  const selectedFlocks = query.data?.flocks ?? [];
  const ids = new Set(selectedFlocks.map(flock => flock.id));
  const reminderRows = (reminders.data ?? []).filter(reminder => {
    if (houseId !== undefined) {
      if (reminder.houseId != null) return reminder.houseId === houseId;
      if (reminder.flockId != null) return ids.has(reminder.flockId);
      return false;
    }
    return reminder.flockId == null || ids.has(reminder.flockId);
  });
  const groups = groupBoardReminders(reminderRows, today);
  const tiles = selectedFlocks.map(flock => buildFlockBoardTile(flock, query.data?.records ?? [], today));
  const refreshed = query.data?.refreshedAt ? new Date(query.data.refreshedAt).toLocaleString("en-ZA", { timeZone: timezone }) : "Not yet refreshed";
  const openWindow = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const opened = window.open("/operations-board", "_blank", "popup,width=1600,height=1000");
    if (opened) { opened.opener = null; event.preventDefault(); }
    // If pop-ups are blocked, the ordinary new-tab link remains usable.
  };
  const fullscreen = async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { toast.error("Full screen is unavailable. Use your browser's full-screen control."); }
  };
  return <main className="min-h-screen bg-muted/30 p-4 md:p-6">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-4"><div><a href="/" className="text-sm text-primary hover:underline">← Dashboard</a><h1 className="text-2xl font-bold md:text-3xl">Flock Operations Board</h1><p className="text-sm text-muted-foreground">Reminders, feed phases and recorded ration usage</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={fullscreen}>Full screen</Button><a href="/operations-board" target="_blank" rel="noopener noreferrer" onClick={openWindow} className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Open in new window</a><Button variant="outline" onClick={() => { query.refetch(); reminders.refetch(); }} disabled={query.isFetching || reminders.isFetching}>Refresh</Button></div></header>
    <div className="mb-4 flex flex-wrap items-center gap-4"><Label htmlFor="board-house">House</Label><select id="board-house" className="rounded border bg-background px-3 py-2 text-sm" value={houseId ?? "all"} onChange={event => setHouseId(event.target.value === "all" ? undefined : Number(event.target.value))}><option value="all">All houses</option>{(query.data?.houses ?? []).map(house => <option key={house.id} value={house.id}>{house.name}</option>)}</select><Badge variant="secondary">Planned · Active · Harvesting</Badge><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeClosed} onChange={event => setIncludeClosed(event.target.checked)} />Include completed / cancelled</label><p className="ml-auto text-xs text-muted-foreground">Last feed refresh: {refreshed} · Refresh every 30 sec while open</p></div>
    {(query.isError || reminders.isError) && <div role="alert" className="mb-4 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">{query.isError && <p>Feed board refresh failed: {query.error.message}. Any displayed totals are from the last successful refresh.</p>}{reminders.isError && <p>Reminder refresh failed: {reminders.error.message}. Check before acting on older reminders.</p>}</div>}
    <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
      <Card><CardHeader><CardTitle>Reminders &amp; actions</CardTitle><p className="text-xs text-muted-foreground">Pending tasks, sorted by company calendar date</p></CardHeader><CardContent className="space-y-5">{reminders.isLoading ? <p>Loading reminders…</p> : (["overdue", "today", "upcoming", "invalid"] as const).map(group => <section key={group}><h2 className={`mb-2 flex justify-between font-semibold ${group === "overdue" ? "text-red-700" : ""}`}>{group === "invalid" ? "Invalid dates—review" : group.charAt(0).toUpperCase() + group.slice(1)}<Badge variant="outline">{groups[group].length}</Badge></h2>{groups[group].length === 0 ? <p className="text-xs text-muted-foreground">No pending tasks</p> : <div className="space-y-2">{groups[group].map(reminder => <article className="rounded border p-3" key={reminder.id}><div className="flex items-start gap-2"><input type="checkbox" checked={false} aria-label={`Complete ${reminder.title}`} disabled={update.isPending} onChange={() => { setAction({ id: reminder.id, title: reminder.title, status: "completed" }); setNotes(""); }} /><strong className="text-sm">{reminder.title}</strong></div><p className="my-2 text-xs text-muted-foreground">{reminder.houseId == null ? "Farm task" : houses.get(reminder.houseId) ?? `House ${reminder.houseId}`}{reminder.flockId != null ? ` · ${selectedFlocks.find(flock => flock.id === reminder.flockId)?.flockNumber ?? `Flock ${reminder.flockId}`}` : ""}</p><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs">Due: {(() => { try { return getFlockPlacementDate(reminder.dueDate); } catch { return "Invalid date"; } })()}</span><div className="flex gap-1"><Button size="sm" variant="outline" disabled={update.isPending} onClick={() => { setAction({ id: reminder.id, title: reminder.title, status: "completed" }); setNotes(""); }}>Complete</Button><Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => { setAction({ id: reminder.id, title: reminder.title, status: "dismissed" }); setNotes(""); }}>Dismiss</Button></div></div></article>)}</div>}</section>)}<a href="/reminders" className="block border-t pt-3 text-sm text-primary hover:underline">View all reminders →</a></CardContent></Card>
      <section><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">Flock feed phases · {tiles.length} flocks</h2><p className="text-xs text-muted-foreground">Current phase: <span className="text-green-700">Green &lt;90%</span> · <span className="text-amber-700">Amber 90–&lt;100%</span> · <span className="text-red-700">Red ≥100%</span></p></div>{query.isLoading ? <p>Loading flock feed records…</p> : tiles.length === 0 ? <Card><CardContent className="p-6">No flocks match these filters.</CardContent></Card> : <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{tiles.map(tile => <FlockFeedTile key={tile.flock.id} tile={tile} houseName={houses.get(tile.flock.houseId) ?? `House ${tile.flock.houseId}`} />)}</div>}<p className="mt-4 rounded border bg-background p-3 text-xs leading-relaxed text-muted-foreground">Budget = saved phase kg/bird × initial placement count. Losses and harvesting do not automatically reduce it. Balance is allocation allowance, not physical feed stock. The saved bird count is not verified physical stock. Estimates and missing records require review; alerts never stop feeding. Silo visual levels are not converted to kilograms.</p></section>
    </div>
    <Dialog open={action !== null} onOpenChange={open => { if (!open && !update.isPending) setAction(null); }}><DialogContent><DialogHeader><DialogTitle>{action?.status === "completed" ? "Complete reminder" : "Dismiss reminder"}</DialogTitle><DialogDescription>{action?.title}</DialogDescription></DialogHeader><Label htmlFor="board-action-notes">Action notes (optional)</Label><Textarea id="board-action-notes" rows={3} value={notes} onChange={event => setNotes(event.target.value)} /><p className="text-xs text-muted-foreground">Recorded as {user.name || user.email}.</p><DialogFooter><Button variant="outline" disabled={update.isPending} onClick={() => setAction(null)}>Cancel</Button><Button disabled={update.isPending || action === null} onClick={() => { if (action) update.mutate({ id: action.id, status: action.status, actionNotes: notes || undefined }); }}>{update.isPending ? "Saving…" : "Confirm"}</Button></DialogFooter></DialogContent></Dialog>
  </main>;
}
