import React from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type FeedingMethod = "bags" | "silos" | "mixed";
export type FeedSource = "bags" | "silo_a" | "silo_b";
export type FeedMeasurement = "recorded" | "estimated" | "unmeasured";

export const feedingMethodLabels: Record<FeedingMethod, string> = {
  bags: "Bags",
  silos: "House silos",
  mixed: "Mixed",
};
export const feedSourceLabels: Record<FeedSource, string> = {
  bags: "Bags",
  silo_a: "Silo A",
  silo_b: "Silo B",
};
export const feedMeasurementLabels: Record<FeedMeasurement, string> = {
  recorded: "Recorded kg",
  estimated: "Estimated kg",
  unmeasured: "Consumption not measured",
};

export type FeedRecordingValue = {
  feedSources: FeedSource[] | null;
  feedMeasurement: FeedMeasurement | null;
  feedConsumed: number;
};

/** Sources describe ONE existing daily total; metadata edits never split or sum it. */
export function FeedRecordingFields({ value, onChange, idPrefix }: {
  value: FeedRecordingValue;
  onChange: (patch: Partial<FeedRecordingValue>) => void;
  idPrefix: string;
}) {
  return (
    <section className="space-y-3 mt-4" aria-label="Daily feed recording metadata">
      <fieldset className="space-y-2" aria-describedby={`${idPrefix}-sources-help`}>
        <legend className="text-sm font-medium">Feed source(s)</legend>
        <div className="flex flex-wrap items-center gap-4">
          {(Object.keys(feedSourceLabels) as FeedSource[]).map(source => (
            <div key={source} className="flex items-center gap-2">
              <Checkbox
                id={`${idPrefix}-${source}`}
                checked={value.feedSources?.includes(source) ?? false}
                onCheckedChange={checked => {
                  const sources = value.feedSources ?? [];
                  onChange({
                    feedSources: checked === true
                      ? Array.from(new Set([...sources, source]))
                      : sources.filter(existing => existing !== source),
                  });
                }}
              />
              <Label htmlFor={`${idPrefix}-${source}`}>{feedSourceLabels[source]}</Label>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {value.feedSources === null ? "Not specified" : value.feedSources.length === 0 ? "No sources selected" : "Sources explicitly selected"}
          </span>
          {value.feedSources !== null && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ feedSources: null })}>
              Clear source metadata
            </Button>
          )}
        </div>
        <p id={`${idPrefix}-sources-help`} className="text-xs text-muted-foreground">
          All selected sources describe the one daily feed total above; do not add the total again for each source. Silo A and Silo B belong to this house. Sources are independent of the flock’s current feeding method.
        </p>
      </fieldset>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-measurement`}>Consumption basis</Label>
        <Select
          value={value.feedMeasurement ?? "not_specified"}
          onValueChange={selection => {
            const feedMeasurement = selection === "not_specified" ? null : selection as FeedMeasurement;
            onChange({
              feedMeasurement,
              // Only an explicit operator choice changes quantity, never hydration.
              ...(feedMeasurement === "unmeasured" ? { feedConsumed: 0 } : {}),
            });
          }}
        >
          <SelectTrigger id={`${idPrefix}-measurement`} aria-describedby={`${idPrefix}-measurement-help`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="not_specified">Not specified (legacy)</SelectItem>
            {(Object.keys(feedMeasurementLabels) as FeedMeasurement[]).map(basis => (
              <SelectItem key={basis} value={basis}>{feedMeasurementLabels[basis]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={`${idPrefix}-measurement-help`} className="text-xs text-muted-foreground" role={value.feedMeasurement === "unmeasured" ? "status" : undefined}>
          {value.feedMeasurement === "unmeasured"
            ? "Quantity is disabled. Unmeasured consumption is excluded from the operations board’s quantified total. Choosing this basis stores 0 as a placeholder, not measured zero."
            : value.feedMeasurement === "estimated"
              ? "Enter the estimated daily total in kg; it remains explicitly estimated."
              : value.feedMeasurement === "recorded"
                ? "Enter the manually recorded daily total in kg; no fixed bag size is assumed."
                : "Legacy or unspecified basis is retained until you explicitly choose one; it does not confirm a measurement."}
          {" "}Visual silo levels are not converted to kg.
        </p>
      </div>
    </section>
  );
}
