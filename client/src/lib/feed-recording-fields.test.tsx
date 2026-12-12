import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { FeedRecordingFields, feedingMethodLabels, type FeedRecordingValue } from "../components/FeedRecordingFields";
import { Input } from "../components/ui/input";
import { buildDailyLossUpdate, emptyDailyLossForm, hydrateDailyLossForm, validateDailyLossForm } from "./daily-loss-form";
import { getFlockPlacementDate, getFlockAgeDays, getFlockRecordDay } from "../../../shared/flock-placement";
import { productionToday } from "../../../shared/production-report-dates";
import { allocationPayload, blankFeedAllocationForm, hydrateFeedAllocationForm } from "../../../shared/flock-feed-allocation";

const detailText = readFileSync("client/src/pages/FlockDetail.tsx", "utf8");
const flocksText = readFileSync("client/src/pages/Flocks.tsx", "utf8");
const parse = (text: string) => ts.createSourceFile("page.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const detail = parse(detailText);
const flocks = parse(flocksText);
function nodes(file: ts.Node, predicate: (node: ts.Node) => boolean): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => { if (predicate(node)) found.push(node); ts.forEachChild(node, visit); };
  visit(file);
  return found;
}
// Execute expressions extracted from the real page AST, not duplicated handlers.
function evaluate<T = any>(expression: string, scope: Record<string, unknown>): T {
  const code = ts.transpileModule(`const result = (${expression});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, module: ts.ModuleKind.None },
  }).outputText;
  return new Function(...Object.keys(scope), `${code}\nreturn result;`)(...Object.values(scope));
}
function initializer(file: ts.SourceFile, name: string): string {
  const declaration = nodes(file, node => ts.isVariableDeclaration(node) && node.name.getText(file) === name)[0] as ts.VariableDeclaration;
  if (!declaration?.initializer) throw new Error(`Missing actual declaration ${name}`);
  return declaration.initializer.getText(file);
}
function initialState(file: ts.SourceFile, setter: string, scope: Record<string, unknown>) {
  const declaration = nodes(file, node => ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name)
    && node.name.elements.some(element => ts.isBindingElement(element) && element.name.getText(file) === setter))[0] as ts.VariableDeclaration;
  const call = declaration.initializer as ts.CallExpression;
  return evaluate(call.arguments[0].getText(file), scope);
}
function findControl(node: React.ReactNode, matches: (element: React.ReactElement<any>) => boolean): React.ReactElement<any> | undefined {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<any>(child)) continue;
    if (matches(child)) return child;
    const nested = findControl((child.props as { children?: React.ReactNode }).children, matches);
    if (nested) return nested;
  }
}
function metadata(initial: FeedRecordingValue) {
  let form = initial;
  const view = () => FeedRecordingFields({ value: form, idPrefix: "test-feed", onChange: patch => { form = { ...form, ...patch }; } });
  return {
    value: () => form,
    source(source: string, checked: boolean) {
      const checkbox = findControl(view(), element => element.props.id === `test-feed-${source}`);
      if (!checkbox) throw new Error("Source control missing");
      checkbox.props.onCheckedChange(checked);
    },
    basis(basis: string) {
      const select = findControl(view(), element => typeof element.props.onValueChange === "function");
      if (!select) throw new Error("Basis control missing");
      select.props.onValueChange(basis);
    },
    clear() {
      const button = findControl(view(), element => element.props.children === "Clear source metadata");
      if (!button) throw new Error("Explicit clear control missing");
      expect(button.props.type).toBe("button");
      button.props.onClick();
    },
  };
}
const blank: FeedRecordingValue = { feedConsumed: 0, feedSources: null, feedMeasurement: null };

describe("actual FeedRecordingFields controls", () => {
  it("SSR renders controlled legacy null sources with no inferred measurements", () => {
    const html = renderToStaticMarkup(<FeedRecordingFields value={blank} idPrefix="test-feed" onChange={() => {}} />);
    expect(html.match(/aria-checked="false"/g)).toHaveLength(3);
    for (const label of ["Bags", "Silo A", "Silo B", "Not specified", "Consumption basis", "one daily feed total", "Visual silo levels are not converted to kg"]) expect(html).toContain(label);
    expect(html).not.toContain("Clear source metadata");
  });
  it("SSR renders selected source metadata and explicit estimated/unmeasured notes", () => {
    const estimated = renderToStaticMarkup(<FeedRecordingFields value={{ feedConsumed: 80, feedSources: ["bags", "silo_b"], feedMeasurement: "estimated" }} idPrefix="test-feed" onChange={() => {}} />);
    expect(estimated.match(/aria-checked="true"/g)).toHaveLength(2);
    expect(estimated).toContain("remains explicitly estimated");
    const unmeasured = renderToStaticMarkup(<FeedRecordingFields value={{ ...blank, feedMeasurement: "unmeasured" }} idPrefix="test-feed" onChange={() => {}} />);
    expect(unmeasured).toContain("Quantity is disabled");
    expect(unmeasured).toContain("not measured zero");
    expect(unmeasured).toContain('role="status"');
  });
  it("actual source callbacks select multiple unique sources without touching the single total or basis", () => {
    const fields = metadata({ ...blank, feedConsumed: 123.4, feedMeasurement: "estimated" });
    fields.source("bags", true);
    fields.source("silo_a", true);
    fields.source("silo_b", true);
    fields.source("silo_a", true);
    expect(fields.value()).toEqual({ feedConsumed: 123.4, feedSources: ["bags", "silo_a", "silo_b"], feedMeasurement: "estimated" });
    fields.source("bags", false);
    fields.source("silo_a", false);
    fields.source("silo_b", false);
    expect(fields.value().feedSources).toEqual([]);
    fields.clear();
    expect(fields.value()).toEqual({ feedConsumed: 123.4, feedSources: null, feedMeasurement: "estimated" });
  });
  it("only explicit unmeasured choice resets quantity; other basis changes preserve historical kg", () => {
    const fields = metadata({ feedConsumed: 71.2, feedSources: ["silo_a"], feedMeasurement: null });
    fields.basis("estimated");
    expect(fields.value().feedConsumed).toBe(71.2);
    fields.basis("recorded");
    expect(fields.value().feedConsumed).toBe(71.2);
    fields.basis("not_specified");
    expect(fields.value().feedMeasurement).toBeNull();
    expect(fields.value().feedConsumed).toBe(71.2);
    fields.basis("unmeasured");
    expect(fields.value()).toEqual({ feedConsumed: 0, feedSources: ["silo_a"], feedMeasurement: "unmeasured" });
    fields.basis("recorded");
    expect(fields.value().feedConsumed).toBe(0);
  });
});

function dailyHarness() {
  const state: Record<string, any> = {
    flockId: 17, flock: { placementDate: "2026-12-01", feedingMethod: "silos" }, companyTimezone: "Africa/Johannesburg",
    companyToday: () => "2026-12-12", toast: { error: vi.fn() },
    getFlockPlacementDate, getFlockAgeDays, getFlockRecordDay, productionToday,
    buildDailyLossUpdate, emptyDailyLossForm, hydrateDailyLossForm, validateDailyLossForm,
    createDailyRecord: { mutate: vi.fn() }, updateDailyRecord: { mutate: vi.fn() },
    editingRecordId: null,
  };
  state.setDailyRecordForm = (next: any) => { state.dailyRecordForm = typeof next === "function" ? next(state.dailyRecordForm) : next; };
  state.setDailyLossForm = (next: any) => { state.dailyLossForm = next; };
  state.setEditingRecordId = (next: any) => { state.editingRecordId = next; };
  state.setEditDailyRecordDialogOpen = vi.fn();
  state.dailyRecordForm = initialState(detail, "setDailyRecordForm", state);
  state.dailyLossForm = { ...emptyDailyLossForm(), foundDead: "0", culls: "0" };
  const run = (name: string, ...args: any[]) => evaluate<(...args: any[]) => any>(initializer(detail, name), state)(...args);
  return { state, run };
}
const record = {
  id: 19, recordDate: "2026-12-05", dayNumber: 4, mortality: 2, culls: null, cullReason: null,
  feedConsumed: "71.200", feedType: "grower", feedSources: ["silo_b", "bags"], feedMeasurement: "estimated",
  waterConsumed: "120.5", averageWeight: "0.245", weightSamples: "0.24,0.25", temperature: "26", humidity: "60", notes: "saved notes",
};

describe("real FlockDetail handlers extracted from AST", () => {
  it("initial state and actual reset use unspecified metadata independent of flock feeding method", () => {
    const { state, run } = dailyHarness();
    expect(state.dailyRecordForm).toMatchObject(blank);
    state.dailyRecordForm.feedSources = ["silo_b"];
    state.dailyRecordForm.feedMeasurement = "unmeasured";
    run("resetDailyRecordForm");
    expect(state.dailyRecordForm).toMatchObject({ ...blank, feedType: "starter", notes: "" });
    expect(state.dailyLossForm).toEqual(emptyDailyLossForm());
    expect(state.dailyRecordForm.recordDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("actual Add-open callback clears prior draft/edit metadata without inferring sources from flock method", () => {
    const { state } = dailyHarness();
    state.dailyRecordForm.feedSources = ["silo_a"];
    state.dailyRecordForm.feedMeasurement = "estimated";
    state.dailyRecordForm.notes = "existing draft";
    const attribute = nodes(detail, node => ts.isJsxAttribute(node) && node.name.getText(detail) === "onOpenChange"
      && Boolean(node.initializer?.getText(detail).includes("setDailyRecordDialogOpen(open)")))[0] as ts.JsxAttribute;
    const change = evaluate<(open: boolean) => void>((attribute.initializer as ts.JsxExpression).expression!.getText(detail), {
      ...state, dailyRecords: [record], setPrevFeedType: vi.fn(), setDailyRecordDialogOpen: vi.fn(),
    });
    change(true);
    expect(state.dailyRecordForm).toMatchObject({ feedSources: null, feedMeasurement: null, feedType: "grower", notes: "existing draft" });
    expect(state.dailyLossForm).toEqual(emptyDailyLossForm());
  });
  it.each([
    { feedSources: null, feedMeasurement: null },
    { feedSources: [], feedMeasurement: "recorded" },
    { feedSources: ["silo_b", "bags"], feedMeasurement: "estimated" },
    { feedSources: ["silo_a"], feedMeasurement: "unmeasured" },
    { feedSources: undefined, feedMeasurement: undefined },
  ])("hydrates exact nullable metadata and preserves historical quantity on unrelated edit: %j", metadata => {
    const { state, run } = dailyHarness();
    const saved = { ...record, ...metadata };
    run("handleEditDailyRecord", saved);
    expect(state.dailyRecordForm.feedSources).toEqual(metadata.feedSources ?? null);
    if (metadata.feedSources) expect(state.dailyRecordForm.feedSources).not.toBe(saved.feedSources);
    expect(state.dailyRecordForm.feedMeasurement).toBe(metadata.feedMeasurement ?? null);
    expect(state.dailyRecordForm.feedConsumed).toBe(71.2);
    expect(state.dailyRecordForm).toMatchObject({ recordDate: "2026-12-05", dayNumber: 4, waterConsumed: 120.5, weightSamples: "0.24,0.25", notes: "saved notes" });
    state.dailyRecordForm.notes = "unrelated edit";
    run("handleUpdateDailyRecord");
    const payload = state.updateDailyRecord.mutate.mock.calls[0][0];
    expect(payload).toMatchObject({ id: 19, flockId: 17, feedConsumed: 71.2, feedType: "grower", feedSources: metadata.feedSources ?? null, feedMeasurement: metadata.feedMeasurement ?? null, notes: "unrelated edit", waterConsumed: 120.5 });
    expect(payload).not.toHaveProperty("recordDate");
    expect(payload).not.toHaveProperty("dayNumber");
    expect(payload).not.toHaveProperty("losses");
  });
  it("create sends exactly one total with explicit nullable fields and existing coherent loss/date payload", () => {
    const { state, run } = dailyHarness();
    run("handleSubmitDailyRecord");
    expect(state.createDailyRecord.mutate.mock.calls[0][0]).toMatchObject({ flockId: 17, feedSources: null, feedMeasurement: null, feedConsumed: 0, dayNumber: 11, losses: { foundDead: 0, culls: 0 } });
    state.dailyRecordForm = { ...state.dailyRecordForm, feedSources: ["bags", "silo_a", "silo_b"], feedMeasurement: "recorded", feedConsumed: 100 };
    run("handleSubmitDailyRecord");
    expect(state.createDailyRecord.mutate).toHaveBeenCalledTimes(2);
    expect(state.createDailyRecord.mutate.mock.calls[1][0]).toMatchObject({ feedConsumed: 100, feedSources: ["bags", "silo_a", "silo_b"], feedMeasurement: "recorded" });
    expect(state.createDailyRecord.mutate.mock.calls[1][0].recordDate.toISOString()).toBe("2026-12-12T00:00:00.000Z");
    state.dailyLossForm.foundDead = "";
    run("handleSubmitDailyRecord");
    expect(state.createDailyRecord.mutate).toHaveBeenCalledTimes(2);
    expect(state.toast.error).toHaveBeenCalled();
  });
  it("both actual dialog component callbacks preserve unrelated form state and zero only on explicit basis choice", () => {
    const { state, run } = dailyHarness();
    run("handleEditDailyRecord", record);
    const components = nodes(detail, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(detail) === "FeedRecordingFields") as ts.JsxSelfClosingElement[];
    expect(components).toHaveLength(2);
    for (const component of components) {
      state.dailyRecordForm.feedConsumed = 71.2;
      const element = evaluate<React.ReactElement<any>>(component.getText(detail), { ...state, React, FeedRecordingFields });
      const fields = FeedRecordingFields(element.props);
      const select = findControl(fields, control => typeof control.props.onValueChange === "function")!;
      select.props.onValueChange("unmeasured");
      expect(state.dailyRecordForm).toMatchObject({ feedConsumed: 0, feedSources: ["silo_b", "bags"], feedMeasurement: "unmeasured", notes: "saved notes", temperature: 26 });
    }
    run("handleUpdateDailyRecord");
    expect(state.updateDailyRecord.mutate.mock.calls[0][0]).toMatchObject({ feedConsumed: 0, feedMeasurement: "unmeasured" });
  });
  it("both real quantity inputs SSR disable only for unmeasured basis", () => {
    const inputs = nodes(detail, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(detail) === "Input"
      && /id="(?:edit-)?feedConsumed"/.test(node.attributes.getText(detail))) as ts.JsxSelfClosingElement[];
    expect(inputs).toHaveLength(2);
    for (const feedMeasurement of [null, "recorded", "estimated", "unmeasured"]) {
      for (const input of inputs) {
        const element = evaluate<React.ReactElement>(input.getText(detail), { React, Input, dailyRecordForm: { feedConsumed: 71.2, feedMeasurement }, setDailyRecordForm: vi.fn() });
        const html = renderToStaticMarkup(element);
        expect(html.includes('disabled=""')).toBe(feedMeasurement === "unmeasured");
        expect(html).toContain('value="71.2"');
      }
    }
  });
  it("successful daily mutations invalidate board plus existing caches; chronological history remains", () => {
    const invalidation = initializer(detail, "invalidateDailyRecordCaches");
    const invalidate = vi.fn();
    evaluate<() => void>(invalidation, { flockId: 17, utils: { flocks: new Proxy({}, { get: () => ({ invalidate }) }), operationsBoard: { get: { invalidate } } } })();
    expect(invalidate).toHaveBeenCalledTimes(8);
    for (const name of ["createDailyRecord", "updateDailyRecord", "deleteDailyRecord"]) expect(initializer(detail, name)).toContain("invalidateDailyRecordCaches()");
    expect(detailText).toContain("new Date(a.recordDate).getTime() - new Date(b.recordDate).getTime()");
    expect(detailText).toContain('record.feedMeasurement === "unmeasured" ? "Not measured"');
  });
});

function flockHarness() {
  const state: Record<string, any> = {
    editMode: false, editingFlockId: null, editLoadState: "idle", initialSelections: null, editLoadVersion: { current: 0 },
    toast: { error: vi.fn() }, getFlockPlacementDate, allocationPayload, blankFeedAllocationForm, hydrateFeedAllocationForm,
    FLOCK_FORM_DEFAULTS: { growingPeriod: 42, starterToDay: 10, growerToDay: 24 },
    createFlock: { mutate: vi.fn() }, updateFlock: { mutate: vi.fn() },
    utils: { flocks: { getVaccinationSchedules: { fetch: vi.fn().mockResolvedValue([]) }, getStressPackSchedules: { fetch: vi.fn().mockResolvedValue([]) } }, reminderTemplates: { getAppliedTemplates: { fetch: vi.fn().mockResolvedValue([]) } }, reminders: { list: { fetch: vi.fn().mockResolvedValue([]) } } },
  };
  for (const [setter, key] of [["setFormData", "formData"], ["setInitialSelections", "initialSelections"], ["setEditLoadState", "editLoadState"], ["setEditMode", "editMode"], ["setEditingFlockId", "editingFlockId"]]) state[setter] = (next: any) => { state[key] = next; };
  for (const setter of ["setAttachedCustomReminders", "setDialogOpen", "setCopyMode"]) state[setter] = vi.fn();
  for (const name of ["selectionKey", "sameSelections", "removesSelection", "optionalDay"]) state[name] = evaluate(initializer(flocks, name), state);
  state.formData = initialState(flocks, "setFormData", state);
  const run = (name: string, ...args: any[]) => evaluate<(...args: any[]) => any>(initializer(flocks, name), state)(...args);
  return { state, run };
}

describe("real Flocks feeding-method integration", () => {
  it("actual initial and reset form explicitly use null", () => {
    const { state, run } = flockHarness();
    expect(state.formData.feedingMethod).toBeNull();
    state.formData.feedingMethod = "mixed";
    run("resetForm");
    expect(state.formData.feedingMethod).toBeNull();
    expect(state.initialSelections).toBeNull();
  });
  it.each([null, "bags", "silos", "mixed"])("actual edit hydration and create/update payload preserve method %j", async feedingMethod => {
    const { state, run } = flockHarness();
    await run("openEdit", { id: 17, flockNumber: "F17", houseId: 3, placementDate: "2026-12-01", initialCount: 1000, feedingMethod });
    expect(state.formData.feedingMethod).toBe(feedingMethod);
    expect(state.editLoadState).toBe("ready");
    run("handleSubmit", { preventDefault: vi.fn() });
    const update = state.updateFlock.mutate.mock.calls[0][0];
    expect(update).toMatchObject({ id: 17, feedingMethod });
    expect(update).not.toHaveProperty("feedSources");
    expect(update).not.toHaveProperty("feedMeasurement");
    expect(update).not.toHaveProperty("vaccinationSchedules");
    state.editMode = false;
    run("handleSubmit", { preventDefault: vi.fn() });
    expect(state.createFlock.mutate.mock.calls[0][0]).toMatchObject({ feedingMethod });
  });
  it("actual method selector maps Not specified to null without altering other fields", () => {
    const { state } = flockHarness();
    const select = nodes(flocks, node => ts.isJsxAttribute(node) && node.name.getText(flocks) === "onValueChange"
      && Boolean(node.initializer?.getText(flocks).includes("feedingMethod:")))[0] as ts.JsxAttribute;
    const expression = (select.initializer as ts.JsxExpression).expression!;
    const change = evaluate<(value: string) => void>(expression.getText(flocks), state);
    change("mixed");
    expect(state.formData.feedingMethod).toBe("mixed");
    change("not_specified");
    expect(state.formData.feedingMethod).toBeNull();
    expect(state.formData.vaccinationSchedules).toEqual([]);
    expect(feedingMethodLabels).toEqual({ bags: "Bags", silos: "House silos", mixed: "Mixed" });
    for (const name of ["createFlock", "updateFlock", "deleteFlock"]) expect(initializer(flocks, name)).toContain("utils.operationsBoard.get.invalidate()");
    expect(flocksText).toContain('value={formData.feedingMethod ?? "not_specified"}');
    expect(flocksText).toContain('user?.role !== "chicken_house_operator"');
  });
});
