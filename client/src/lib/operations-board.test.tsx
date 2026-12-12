import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { buildFlockBoardTile, type BoardFlock } from "@shared/flock-operations-board";

const state = vi.hoisted(() => ({
  user: { id: 7, name: "Test operator", email: "operator@example.test" } as any,
  loading: false, query: {} as any, reminders: {} as any,
  queries: [] as any[], mutations: [] as any[], events: [] as any[],
  mutationOptions: {} as any, invalidate: vi.fn(), mutate: vi.fn(), refetch: vi.fn(),
}));
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: state.user, loading: state.loading }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ reminders: Object.fromEntries(["listAll", "list", "getToday", "getUpcoming", "getCompletedHistory"].map(name => [name, { invalidate: state.invalidate }])) }),
  operationsBoard: { get: { useQuery: (input: any, options: any) => { state.queries.push({ input, options, kind: "feed" }); return state.query; } } },
  reminders: { listAll: { useQuery: (_: any, options: any) => { state.queries.push({ options, kind: "reminders" }); return state.reminders; } }, updateStatus: { useMutation: (options: any) => { state.mutationOptions = options; return { mutate: state.mutate, isPending: false }; } } },
} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, onClick, ...props }: any) => { if (onClick) state.events.push({ kind: "button", children, onClick, props }); return React.createElement("button", { disabled: props.disabled }, children); } }));
vi.mock("@/components/ui/card", () => Object.fromEntries(["Card", "CardContent", "CardHeader", "CardTitle"].map(name => [name, ({ children, ...props }: any) => React.createElement("div", props, children)])));
vi.mock("@/components/ui/badge", () => ({ Badge: ({ children }: any) => React.createElement("span", null, children) }));
vi.mock("@/components/ui/dialog", () => Object.fromEntries(["Dialog", "DialogContent", "DialogDescription", "DialogFooter", "DialogHeader", "DialogTitle"].map(name => [name, ({ children }: any) => React.createElement("div", null, children)])));
vi.mock("@/components/ui/textarea", () => ({ Textarea: (props: any) => React.createElement("textarea", props) }));
vi.mock("@/components/ui/label", () => ({ Label: ({ children, ...props }: any) => React.createElement("label", props, children) }));
import OperationsBoard from "@/pages/OperationsBoard";
import { FlockFeedTile } from "@/components/FlockFeedTile";
const flock = (): BoardFlock => ({ id: 1, flockNumber: "TEST-FLOCK", houseId: 1, status: "active", placementDate: "2026-12-12", initialCount: 1000, currentCount: 950, feedingMethod: "bags", starterFromDay: 0, starterToDay: 10, growerFromDay: 11, growerToDay: 24, finisherFromDay: 25, finisherToDay: 42, starterAllocationKgPerBird: "0.693", growerAllocationKgPerBird: "1.094", finisherAllocationKgPerBird: "0.733" });
beforeEach(() => {
  vi.clearAllMocks(); state.user = { id: 7, name: "Test operator", email: "operator@example.test" }; state.loading = false; state.queries = []; state.events = [];
  state.query = { data: { flocks: [flock()], houses: [{ id: 1, name: "House 1" }], records: [{ id: 1, flockId: 1, recordDate: "2026-12-12", dayNumber: 0, feedType: "starter", feedConsumed: "100", feedSources: ["bags"], feedMeasurement: "recorded" }], timezone: "Africa/Johannesburg", refreshedAt: "2026-12-12T06:00:00Z" }, isLoading: false, isFetching: false, isError: false, refetch: state.refetch };
  state.reminders = { data: [{ id: 1, flockId: 1, houseId: 1, title: "Test task", dueDate: "2026-12-12", status: "pending" }], isLoading: false, isFetching: false, isError: false, refetch: state.refetch };
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-12T06:00:00Z"));
});
describe("Actual operations board rendering and query/action wiring", () => {
  it("renders the standalone board, method badge, phase totals and separate reminder sections", () => {
    const html = renderToStaticMarkup(<OperationsBoard />); expect(html).toContain("Flock Operations Board"); expect(html).toContain("House 1"); expect(html).toContain("TEST-FLOCK"); expect(html).toContain("Bags"); expect(html).toContain("Overdue"); expect(html).toContain("Upcoming"); expect(html).toContain("Test task"); expect(html).toContain("Recorded / budget kg");
  });
  it("refreshes both queries every 30 seconds even without window focus", () => {
    renderToStaticMarkup(<OperationsBoard />); expect(state.queries).toHaveLength(2); for (const query of state.queries) expect(query.options).toMatchObject({ enabled: true, refetchInterval: 30000, refetchIntervalInBackground: true, retry: false });
  });
  it("defaults to open flocks without a house filter", () => { renderToStaticMarkup(<OperationsBoard />); expect(state.queries[0].input).toEqual({ includeClosed: false, houseId: undefined }); });
  it("does not show cached feed/reminder data when unauthenticated", () => {
    state.user = null; const html = renderToStaticMarkup(<OperationsBoard />); expect(html).toContain("Sign in"); expect(html).not.toContain("TEST-FLOCK"); expect(html).not.toContain("Test task"); expect(state.queries.every(query => query.options.enabled === false)).toBe(true);
  });
  it("does not enable data queries while authentication is loading", () => { state.loading = true; const html = renderToStaticMarkup(<OperationsBoard />); expect(html).toContain("Checking signed-in access"); expect(state.queries.every(query => query.options.enabled === false)).toBe(true); });
  it("shows failed refresh and last-success staleness instead of hiding errors", () => { state.query.isError = true; state.query.error = { message: "Offline" }; const html = renderToStaticMarkup(<OperationsBoard />); expect(html).toContain("Feed board refresh failed"); expect(html).toContain("last successful refresh"); });
  it("shows empty flock state without inventing records", () => { state.query.data.flocks = []; state.query.data.records = []; const html = renderToStaticMarkup(<OperationsBoard />); expect(html).toContain("No flocks match"); expect(html).not.toContain("TEST-FLOCK"); });
  it("exposes new-window and full-screen user controls", () => { const html = renderToStaticMarkup(<OperationsBoard />); expect(html).toContain('href="/operations-board"'); expect(html).toContain('target="_blank"'); expect(html).toContain("Full screen"); });
  it("invalidates existing reminder caches only after successful mutation", () => { renderToStaticMarkup(<OperationsBoard />); expect(state.invalidate).not.toHaveBeenCalled(); state.mutationOptions.onSuccess(); expect(state.invalidate).toHaveBeenCalledTimes(5); });
  it("refresh button actually refetches both feed and reminders", () => { renderToStaticMarkup(<OperationsBoard />); state.events.find(event => event.children === "Refresh").onClick(); expect(state.refetch).toHaveBeenCalledTimes(2); });
  it("does not render reminders for filtered-out closed flocks", () => { state.reminders.data.push({ id: 2, flockId: 99, houseId: 1, title: "Hidden completed flock task", dueDate: "2026-12-12", status: "pending" }); expect(renderToStaticMarkup(<OperationsBoard />)).not.toContain("Hidden completed flock task"); });
});
describe("Actual tile labels and quality states", () => {
  it("renders red over-budget values without changing the saved bird count", () => { const result = buildFlockBoardTile(flock(), [{ id: 1, flockId: 1, recordDate: "2026-12-12", dayNumber: 0, feedType: "starter", feedConsumed: "719.6", feedSources: ["bags"], feedMeasurement: "recorded" }], "2026-12-12"); const html = renderToStaticMarkup(<FlockFeedTile tile={result} houseName="House 1" />); expect(html).toContain('data-tone="red"'); expect(html).toContain("Over 26.6"); expect(html).toContain("Saved count: 950"); });
  it("renders visual-only silo records as unmeasured, not 0%", () => { const f = { ...flock(), feedingMethod: "silos" as const }; const result = buildFlockBoardTile(f, [{ id: 1, flockId: 1, recordDate: "2026-12-12", dayNumber: 0, feedType: "starter", feedConsumed: "0", feedSources: ["silo_a"], feedMeasurement: "unmeasured" }], "2026-12-12"); const html = renderToStaticMarkup(<FlockFeedTile tile={result} houseName="House 1" />); expect(html).toContain("House silos"); expect(html).toContain("Consumption not measured"); expect(html).not.toContain("0.00%"); expect(html).toContain('data-tone="neutral"'); });
  it("labels allowance rather than physical stock", () => { expect(renderToStaticMarkup(<OperationsBoard />)).toContain("Balance is allocation allowance, not physical feed stock"); });
});
describe("Real source integration boundaries", () => {
  it("registers a standalone route and prominent dashboard link", () => { const app = readFileSync("client/src/App.tsx", "utf8"); const home = readFileSync("client/src/pages/Home.tsx", "utf8"); expect(app).toContain('<Route path="/operations-board" component={OperationsBoard} />'); expect(home).toContain('href="/operations-board"'); });
  it("actual confirmation handler sends existing reminder status and notes, never a browser actor", () => {
    const source = readFileSync("client/src/pages/OperationsBoard.tsx", "utf8"); const ast = ts.createSourceFile("board.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression: ts.CallExpression | undefined;
    const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(ast) === "update.mutate") expression = node; ts.forEachChild(node, visit); }; visit(ast); expect(expression).toBeDefined();
    const compiled = ts.transpileModule(`const fn = () => ${expression!.getText(ast)};`, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;
    const run = new Function("update", "action", "notes", compiled + "; return fn();"); run({ mutate: state.mutate }, { id: 22, status: "dismissed" }, "Reviewed by supervisor"); expect(state.mutate).toHaveBeenCalledWith({ id: 22, status: "dismissed", actionNotes: "Reviewed by supervisor" });
  });
});
