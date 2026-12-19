import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const h = vi.hoisted(() => ({ states: [] as any[], cursor: 0, records: [] as any[], allowed: true,
  timezone: "Africa/Johannesburg" as string | undefined, timezoneError: false,
  create: vi.fn(), update: vi.fn(), remove: vi.fn(), refetch: vi.fn(), errors: [] as string[],
}));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  return { ...actual, useState(initial: any) {
    const index = h.cursor++;
    if (!(index in h.states)) h.states[index] = typeof initial === "function" ? initial() : initial;
    return [h.states[index], (value: any) => { h.states[index] = typeof value === "function" ? value(h.states[index]) : value; }];
  } };
});
vi.mock("@/hooks/useFinancialVisibility", () => ({ useFinancialVisibility: () => ({ allowed: h.allowed }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (message: string) => h.errors.push(message) } }));
vi.mock("@/components/HarvestPerformanceChart", () => ({ HarvestPerformanceChart: () => null }));
vi.mock("@/components/ShrinkageAnalysisDashboard", () => ({ ShrinkageAnalysisDashboard: () => null }));
vi.mock("@/components/HarvestHistoryComparison", () => ({ HarvestHistoryComparison: () => null }));
vi.mock("@/lib/trpc", () => {
  const endpoint = (name: string) => ({
    useQuery: () => ({ data: name === "harvest.list" ? h.records : name === "flocks.list" ? [{ id: 9, flockNumber: "FIXTURE", currentCount: 100 }] : name === "system.getDisplayTimezone" ? h.timezone ? { timezone: h.timezone } : undefined : [], isLoading: false, isError: name === "system.getDisplayTimezone" && h.timezoneError, refetch: h.refetch }),
    useMutation: () => ({ mutateAsync: name === "harvest.create" ? h.create : name === "harvest.update" ? h.update : h.remove, isPending: false }),
  });
  return { trpc: new Proxy({}, { get: (_, group: string) => new Proxy({}, { get: (_, method: string) => endpoint(`${group}.${method}`) }) }) };
});
import Harvests from "../pages/Harvests";
function tree(): any { h.cursor = 0; return Harvests(); }
function nodes(value: any): any[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !value.props) return [];
  return [value, ...nodes(value.props.children)];
}
function text(value: any): string { if (Array.isArray(value)) return value.map(text).join(""); if (typeof value === "string" || typeof value === "number") return String(value); return value?.props ? text(value.props.children) : ""; }
function input(id: string) { const n = nodes(tree()).find(n => n.props.id === id); expect(n, id).toBeTruthy(); return n; }
function set(id: string, value: string) { input(id).props.onChange({ target: { value } }); }
function dialog() { return nodes(tree()).find(n => typeof n.props.onOpenChange === "function" && text(n).includes("Harvest Timing")); }
function openCreate() { dialog().props.onOpenChange(true); }
function openEdit() {
  const n = nodes(tree()).find(n => typeof n.props.onClick === "function" && nodes(n.props.children).some(c => c.type?.displayName === "Edit" || c.type?.render?.displayName === "Edit"));
  if (n) return n.props.onClick();
  // Icon component identities vary by installed Lucide version; row actions are the last two buttons.
  const row = nodes(tree()).find(n => text(n).includes("FIXTURE-DEST") && n.props.children instanceof Array && n.props.children.length >= 8);
  const buttons = nodes(row).filter(n => typeof n.props.onClick === "function");
  expect(buttons.length).toBeGreaterThan(0); return buttons[0].props.onClick();
}
async function submit() { await nodes(tree()).find(n => n.type === "form").props.onSubmit({ preventDefault: vi.fn() }); }
function record(overrides: any = {}) { return { id: 7, flockId: 9, harvestDate: "2026-12-13 00:00:00", harvestStartTime: "2026-12-13 06:00:37", feedWithdrawalStartTime: "2026-12-13 00:30:12", transportDepartTime: "2026-12-13 07:15:19", transportArrivalTime: "2026-12-13 08:45:24", chickenCountLoaded: 10, totalLoadedWeightKg: "19.00", destination: "FIXTURE-DEST", notes: "Before", totalRevenue: "100.00", shrinkagePercentage: "1.00", ...overrides }; }
beforeEach(() => {
  vi.clearAllMocks(); h.states = []; h.cursor = 0; h.records = []; h.allowed = true; h.timezone = "Africa/Johannesburg"; h.timezoneError = false; h.errors = [];
  h.create.mockResolvedValue({ id: 8, success: true }); h.update.mockResolvedValue({ success: true });
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-12T22:30:45Z"));
});
afterEach(() => { vi.useRealTimers(); });
describe("Actual harvest page calendar/clock behavior", () => {
  it("list renders the saved calendar day without host/browser conversion", () => { h.records = [record()]; expect(text(tree())).toContain("13/12/2026"); expect(text(tree())).not.toContain("12/12/2026"); });
  it("edit keeps all clock fields, calendar and seconds; rendered HTML has stable inputs", () => {
    h.records = [record()]; openEdit();
    expect(input("harvestDate").props.value).toBe("2026-12-13");
    for (const [id, expected] of [["harvestStartTime", "2026-12-13T06:00:37"], ["feedWithdrawalStartTime", "2026-12-13T00:30:12"], ["transportDepartTime", "2026-12-13T07:15:19"], ["transportArrivalTime", "2026-12-13T08:45:24"]]) {
      expect(input(id).props.value).toBe(expected); expect(input(id).props.step).toBe("1");
      expect(renderToStaticMarkup(input(id))).toContain(`value="${expected}"`);
    }
  });
  it("notes-only edit omits all unchanged temporal keys and does not mutate returned rows", async () => {
    h.records = [record()]; const before = JSON.stringify(h.records); openEdit(); set("notes", "Reviewed only"); await submit();
    expect(h.update).toHaveBeenCalledTimes(1); const payload = h.update.mock.calls[0][0];
    for (const field of ["harvestDate", "harvestStartTime", "feedWithdrawalStartTime", "transportDepartTime", "transportArrivalTime"]) expect(payload.data).not.toHaveProperty(field);
    expect(payload).toMatchObject({ id: 7, data: { notes: "Reviewed only", chickenCountLoaded: 10 } }); expect(payload.data).not.toHaveProperty("flockId"); expect(JSON.stringify(h.records)).toBe(before);
  });
  it("changed clock sends only that temporal field with the entered value", async () => { h.records = [record()]; openEdit(); set("harvestStartTime", "2026-12-13T06:12:48"); await submit(); const data=h.update.mock.calls[0][0].data; expect(data.harvestStartTime).toBe("2026-12-13T06:12:48"); expect(data).not.toHaveProperty("harvestDate"); expect(data).not.toHaveProperty("transportArrivalTime"); });
  it("changed harvest day remains a date-only label", async () => { h.records=[record()]; openEdit(); set("harvestDate","2026-12-14"); await submit(); expect(h.update.mock.calls[0][0].data.harvestDate).toBe("2026-12-14"); });
  it("repeated open/save cannot shift a date or clock", async () => { h.records=[record()]; for(let i=0;i<3;i++){ openEdit(); expect(input("harvestDate").props.value).toBe("2026-12-13"); expect(input("harvestStartTime").props.value).toBe("2026-12-13T06:00:37"); await submit(); } for(const [p] of h.update.mock.calls) expect(p.data).not.toHaveProperty("harvestStartTime"); });
  it("already-shifted historical values are not auto-corrected or rewritten", async () => { h.records=[record({harvestDate:"2026-12-12 00:00:00",harvestStartTime:"2026-12-13 04:00:00"})]; openEdit(); expect(input("harvestDate").props.value).toBe("2026-12-12"); expect(input("harvestStartTime").props.value).toBe("2026-12-13T04:00:00"); await submit(); expect(h.update.mock.calls[0][0].data).not.toHaveProperty("harvestDate"); expect(h.update.mock.calls[0][0].data).not.toHaveProperty("harvestStartTime"); });
  it("new-record defaults use the loaded company clock on opening, not UTC or stale mount time", () => { tree(); vi.setSystemTime(new Date("2026-12-13T22:10:22Z")); openCreate(); expect(input("harvestDate").props.value).toBe("2026-12-14"); expect(input("harvestStartTime").props.value).toBe("2026-12-14T00:10:22"); });
  it("company clock can differ from SAST and browser host", () => { h.timezone="America/New_York"; openCreate(); expect(input("harvestDate").props.value).toBe("2026-12-12"); expect(input("harvestStartTime").props.value).toBe("2026-12-12T17:30:45"); });
  it.each([undefined,"Invalid/Timezone"])("unavailable/invalid company timezone %s does not guess create defaults", zone => { h.timezone=zone; openCreate(); expect(dialog().props.open).toBe(false); expect(h.errors.length).toBeGreaterThan(0); expect(h.create).not.toHaveBeenCalled(); });
  it("failed timezone query disables Create but allows viewing and editing recorded labels", () => { h.timezoneError=true; h.records=[record()]; const button=nodes(tree()).find(n=>text(n)==="Record Harvest" && n.props.disabled!==undefined); expect(button.props.disabled).toBe(true); openEdit(); expect(input("harvestDate").props.value).toBe("2026-12-13"); });
  it("optional absent clocks remain absent from edit payload", async () => { h.records=[record({feedWithdrawalStartTime:null,transportDepartTime:null,transportArrivalTime:null})]; openEdit(); for(const id of ["feedWithdrawalStartTime","transportDepartTime","transportArrivalTime"]) expect(input(id).props.value).toBe(""); await submit(); expect(h.update.mock.calls[0][0].data).not.toHaveProperty("feedWithdrawalStartTime"); });
  it("invalid saved values block edit instead of becoming today", () => { h.records=[record({harvestDate:"2026-02-30 00:00:00"})]; openEdit(); expect(dialog().props.open).toBe(false); expect(h.errors).toContain("Invalid harvest date."); expect(text(tree())).toContain("Invalid date"); });
  it("invalid entered dates are rejected before a create call", async () => { openCreate(); const select=nodes(tree()).find(n=>typeof n.props.onValueChange==="function" && n.props.value==="0"); select.props.onValueChange("9"); set("harvestDate","2026-02-30"); await submit(); expect(h.create).not.toHaveBeenCalled(); expect(h.errors).toContain("Invalid harvest date."); });
  it("create submits ordinary recorded clock/date values unchanged", async () => { openCreate(); nodes(tree()).find(n=>typeof n.props.onValueChange==="function" && n.props.value==="0").props.onValueChange("9"); set("harvestDate","2026-12-13"); set("harvestStartTime","2026-12-13T06:00:37"); await submit(); expect(h.create.mock.calls[0][0]).toMatchObject({flockId:9,harvestDate:"2026-12-13",harvestStartTime:"2026-12-13T06:00:37"}); });
  it("financially restricted create still removes the existing protected fields", async () => { h.allowed=false; openCreate(); nodes(tree()).find(n=>typeof n.props.onValueChange==="function" && n.props.value==="0").props.onValueChange("9"); await submit(); const p=h.create.mock.calls[0][0]; for(const key of ["pricePerKg","paymentTerms","invoiceReference","notes"]) expect(p).not.toHaveProperty(key); });
});
