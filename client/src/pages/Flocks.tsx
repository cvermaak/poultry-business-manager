import { useRef, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, Activity, Eye, Edit, Copy, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocation } from "wouter";
import { formatWeight, convertToKg } from "@/lib/weightUtils";
import { getFlockPlacementDate, getFlockAgeDays } from "@shared/flock-placement";
import { allocationPayload, blankFeedAllocationForm, feedAllocationFields, FEED_ALLOCATION_HINT, hydrateFeedAllocationForm } from "@shared/flock-feed-allocation";
import { feedingMethodLabels, type FeedingMethod } from "@/components/FeedRecordingFields";

// These are the existing form defaults (also 42 in the create parser/schema).
const FLOCK_FORM_DEFAULTS = { growingPeriod: 42, starterToDay: 10, growerToDay: 24 };
const selectionKey = (value: unknown) => JSON.stringify(value);
const sameSelections = (a: unknown[], b: unknown[]) =>
  selectionKey(a.map(selectionKey).sort()) === selectionKey(b.map(selectionKey).sort());
const removesSelection = (previous: unknown[], next: unknown[]) => {
  const remaining = next.map(selectionKey);
  return previous.some(value => {
    const index = remaining.indexOf(selectionKey(value));
    if (index < 0) return true;
    remaining.splice(index, 1);
    return false;
  });
};
const optionalDay = (value: string, fallback: number) => value.trim() === "" ? fallback : Number(value);
const nextFeedDay = (value: string, fallback: number) => {
  const day = optionalDay(value, fallback);
  return Number.isFinite(day) && Number.isInteger(day) ? String(day + 1) : "";
};

export default function Flocks() {
  const { user } = useAuth();
  const [, setLocation] = useLocation();
  const editLoadVersion = useRef(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editingFlockId, setEditingFlockId] = useState<number | null>(null);
  const [copyMode, setCopyMode] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingFlockId, setDeletingFlockId] = useState<number | null>(null);
  const [editLoadState, setEditLoadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [initialSelections, setInitialSelections] = useState<{
    flockId: number;
    vaccinationSchedules: Array<{ vaccineId: number; scheduledDay: number }>;
    stressPackSchedules: Array<{ stressPackId: number; startDay: number; endDay: number; dosageStrength: "single" | "double" | "triple" }>;
    selectedTemplateIds: number[];
  } | null>(null);
  const [attachedCustomReminders, setAttachedCustomReminders] = useState<Array<{ id: number; title: string; dueDate: string; status: string }>>([]);
  const [formData, setFormData] = useState({
    flockNumber: "",
    houseId: "",
    feedingMethod: null as FeedingMethod | null,
    placementDate: "",
    initialCount: "",
    targetSlaughterWeight: "1.70",
    targetDeliveredWeight: "",
    targetCatchingWeight: "",
    growingPeriod: "42",
    weightUnit: "kg" as "grams" | "kg",
    starterFeedType: "premium" as "premium" | "value" | "econo",
    starterToDay: "10",
    growerFeedType: "premium" as "premium" | "value" | "econo",
    growerFromDay: "11",
    growerToDay: "24",
    finisherFeedType: "premium" as "premium" | "value" | "econo",
    finisherFromDay: "25",
    ...blankFeedAllocationForm(),
    notes: "",
    vaccinationProtocol: "standard" as "standard" | "premium" | "none",
    vaccinationSchedules: [] as Array<{ vaccineId: number; scheduledDay: number }>,
    stressPackSchedules: [] as Array<{ stressPackId: number; startDay: number; endDay: number; dosageStrength: "single" | "double" | "triple" }>,
    selectedTemplateIds: [] as number[],
  });

  const { data: flocks, isLoading: flocksLoading, refetch } = trpc.flocks.list.useQuery();
  const { data: houses } = trpc.houses.list.useQuery();
  const { data: displaySettings } = trpc.system.getDisplayTimezone.useQuery();
  const companyTimezone = displaySettings?.timezone || "Africa/Johannesburg";
  const { data: vaccines } = trpc.health.listVaccines.useQuery();
  const { data: stressPacks } = trpc.health.listStressPacks.useQuery();
  const { data: reminderTemplates } = trpc.reminderTemplates.list.useQuery();
  const { data: protocolTemplates } = trpc.health.listProtocolTemplates.useQuery();
  
  // State for saving protocol template
  const [saveProtocolDialogOpen, setSaveProtocolDialogOpen] = useState(false);
  const [protocolTemplateName, setProtocolTemplateName] = useState("");
  const [protocolTemplateDescription, setProtocolTemplateDescription] = useState("");

  const utils = trpc.useUtils();

  const deleteFlock = trpc.flocks.delete.useMutation({
    onSuccess: () => {
      toast.success("Flock deleted successfully");
      setDeleteDialogOpen(false);
      setDeletingFlockId(null);
      utils.flocks.list.invalidate();
      utils.operationsBoard.get.invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "Failed to delete flock");
    },
  });

  const updateFlock = trpc.flocks.update.useMutation({
    onSuccess: () => {
      toast.success("Flock updated successfully");
      editLoadVersion.current++;
      setDialogOpen(false);
      resetForm();
      setEditMode(false);
      setEditingFlockId(null);
      setCopyMode(false);
      utils.flocks.list.invalidate();
      utils.flocks.getById.invalidate();
      utils.operationsBoard.get.invalidate();
    },
    onError: (error) => {
      toast.error(error.message || "Failed to update flock");
    },
  });

  const createFlock = trpc.flocks.create.useMutation({
    onSuccess: async (result) => {
      toast.success("Flock created successfully");
      editLoadVersion.current++;
      setDialogOpen(false);
      refetch();
      resetForm();
      utils.operationsBoard.get.invalidate();
    },
    onError: (error) => {
      toast.error(`Failed to create flock: ${error.message}`);
    },
  });

  const createProtocolTemplate = trpc.health.createProtocolTemplate.useMutation({
    onSuccess: () => {
      toast.success("Health protocol template saved successfully");
      setSaveProtocolDialogOpen(false);
      setProtocolTemplateName("");
      setProtocolTemplateDescription("");
      utils.health.listProtocolTemplates.invalidate();
    },
    onError: (error) => {
      toast.error(`Failed to save protocol template: ${error.message}`);
    },
  });

  const handleSaveProtocolTemplate = () => {
    if (!protocolTemplateName.trim()) {
      toast.error("Please enter a name for the protocol template");
      return;
    }
    if (formData.vaccinationSchedules.length === 0 && formData.stressPackSchedules.length === 0) {
      toast.error("Please add at least one vaccination or stress pack schedule");
      return;
    }
    createProtocolTemplate.mutate({
      name: protocolTemplateName,
      description: protocolTemplateDescription || undefined,
      vaccinationSchedules: formData.vaccinationSchedules,
      stressPackSchedules: formData.stressPackSchedules,
    });
  };

  const handleLoadProtocolTemplate = (templateId: number) => {
    const template = protocolTemplates?.find(t => t.id === templateId);
    if (!template) return;
    
    const vaccSchedules = (template.vaccinationSchedules as Array<{ vaccineId: number; scheduledDay: number }>) || [];
    const stressSchedules = (template.stressPackSchedules as Array<{ stressPackId: number; startDay: number; endDay: number; dosageStrength: "single" | "double" | "triple" }>) || [];
    
    setFormData({
      ...formData,
      vaccinationSchedules: vaccSchedules,
      stressPackSchedules: stressSchedules,
    });
    toast.success(`Loaded protocol: ${template.name}`);
  };

  const resetForm = () => {
    editLoadVersion.current++;
    setInitialSelections(null);
    setEditLoadState("idle");
    setAttachedCustomReminders([]);
    setFormData({
      flockNumber: "",
      houseId: "",
      feedingMethod: null,
      placementDate: "",
      initialCount: "",
      targetSlaughterWeight: "1.70",
      targetDeliveredWeight: "",
      targetCatchingWeight: "",
      growingPeriod: "42",
      weightUnit: "kg",
      starterFeedType: "premium",
      starterToDay: "10",
      growerFeedType: "premium",
      growerFromDay: "11",
      growerToDay: "24",
      finisherFeedType: "premium",
      finisherFromDay: "25",
      ...blankFeedAllocationForm(),
      notes: "",
      vaccinationProtocol: "standard",
      vaccinationSchedules: [],
      stressPackSchedules: [],
      selectedTemplateIds: [],
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editMode && (editLoadState !== "ready" || !initialSelections || initialSelections.flockId !== editingFlockId)) {
      toast.error("Saved reminders and health schedules must load successfully before saving. Please retry.");
      return;
    }
    try {
      const placementDate = getFlockPlacementDate(formData.placementDate);
      const growingPeriod = optionalDay(formData.growingPeriod, FLOCK_FORM_DEFAULTS.growingPeriod);
      const starterToDay = optionalDay(formData.starterToDay, FLOCK_FORM_DEFAULTS.starterToDay);
      const growerToDay = optionalDay(formData.growerToDay, FLOCK_FORM_DEFAULTS.growerToDay);
      const houseId = Number(formData.houseId);
      const initialCount = Number(formData.initialCount);
      const targetSlaughterWeight = Number(formData.targetSlaughterWeight);
      const targetDeliveredWeight = formData.targetDeliveredWeight.trim() ? Number(formData.targetDeliveredWeight) : undefined;
      const targetCatchingWeight = formData.targetCatchingWeight.trim() ? Number(formData.targetCatchingWeight) : undefined;
      if (!formData.flockNumber.trim() || !formData.houseId.trim() || !Number.isInteger(houseId) || houseId <= 0 ||
          !formData.initialCount.trim() || !Number.isInteger(initialCount) || initialCount <= 0 ||
          !formData.targetSlaughterWeight.trim() || !Number.isFinite(targetSlaughterWeight) || targetSlaughterWeight <= 0) {
        throw new Error("Please complete the required flock number, house, placement date and positive bird count/target weight.");
      }
      if (![growingPeriod, starterToDay, growerToDay].every(Number.isInteger) ||
          [targetDeliveredWeight, targetCatchingWeight].some(value => value !== undefined && (!Number.isFinite(value) || value <= 0)) ||
          formData.vaccinationSchedules.some(schedule => !Number.isInteger(schedule.vaccineId) || !Number.isInteger(schedule.scheduledDay)) ||
          formData.stressPackSchedules.some(schedule => ![schedule.stressPackId, schedule.startDay, schedule.endDay].every(Number.isInteger))) {
        throw new Error("Please enter valid finite numeric values for weights, feed days and health schedules.");
      }
      const payload = {
        flockNumber: formData.flockNumber,
        houseId,
        feedingMethod: formData.feedingMethod,
        placementDate: new Date(`${placementDate}T00:00:00.000Z`),
        initialCount,
        targetSlaughterWeight,
        targetDeliveredWeight,
        targetCatchingWeight,
        growingPeriod,
        weightUnit: formData.weightUnit,
        starterFeedType: formData.starterFeedType,
        starterToDay,
        growerFeedType: formData.growerFeedType,
        growerFromDay: optionalDay(formData.growerFromDay, starterToDay + 1),
        growerToDay,
        finisherFeedType: formData.finisherFeedType,
        finisherFromDay: optionalDay(formData.finisherFromDay, growerToDay + 1),
        finisherToDay: growingPeriod,
        notes: formData.notes || undefined,
      };
      if (editMode && editingFlockId && initialSelections) {
        const vaccinesChanged = !sameSelections(initialSelections.vaccinationSchedules, formData.vaccinationSchedules);
        const stressChanged = !sameSelections(initialSelections.stressPackSchedules, formData.stressPackSchedules);
        const templatesChanged = !sameSelections(initialSelections.selectedTemplateIds, formData.selectedTemplateIds);
        const removal = removesSelection(initialSelections.selectedTemplateIds, formData.selectedTemplateIds) ||
          removesSelection(initialSelections.vaccinationSchedules, formData.vaccinationSchedules) ||
          removesSelection(initialSelections.stressPackSchedules, formData.stressPackSchedules);
        if (removal && !window.confirm("Remove the unselected pending generated reminders/health schedules? Custom fixed-date reminders and completed/administered history will be preserved.")) return;
        updateFlock.mutate({
          ...payload,
          id: editingFlockId,
          ...allocationPayload(formData, "edit"),
          ...(vaccinesChanged ? { vaccinationSchedules: formData.vaccinationSchedules } : {}),
          ...(stressChanged ? { stressPackSchedules: formData.stressPackSchedules } : {}),
          ...(templatesChanged ? { selectedTemplateIds: formData.selectedTemplateIds } : {}),
          ...(removal ? { scheduleRemovalConfirmed: true } : {}),
        });
        return;
      }
      createFlock.mutate({
        ...payload,
        starterFromDay: 0,
        ...allocationPayload(formData, "create"),
        vaccinationProtocol: formData.vaccinationProtocol,
        vaccinationSchedules: formData.vaccinationSchedules,
        stressPackSchedules: formData.stressPackSchedules,
        selectedTemplateIds: formData.selectedTemplateIds,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Invalid flock details.");
    }
  };

  const openEdit = async (flock: NonNullable<typeof flocks>[number]) => {
    const requestVersion = ++editLoadVersion.current;
    setEditMode(true);
    setEditingFlockId(flock.id);
    setCopyMode(false);
    setInitialSelections(null);
    setEditLoadState("loading");
    setAttachedCustomReminders([]);
    setDialogOpen(true);
    try {
      const placementDate = getFlockPlacementDate(flock.placementDate);
      const [vacSchedules, spSchedules, selectedTemplateIds, savedReminders] = await Promise.all([
        utils.flocks.getVaccinationSchedules.fetch({ flockId: flock.id }),
        utils.flocks.getStressPackSchedules.fetch({ flockId: flock.id }),
        utils.reminderTemplates.getAppliedTemplates.fetch({ flockId: flock.id }),
        utils.reminders.list.fetch({ flockId: flock.id }),
      ]);
      if (requestVersion !== editLoadVersion.current) return;
      const vaccinationSchedules = vacSchedules.map(vs => ({ vaccineId: vs.vaccineId, scheduledDay: vs.scheduledDay }));
      const stressPackSchedules = spSchedules.map(sp => ({ stressPackId: sp.stressPackId, startDay: sp.startDay, endDay: sp.endDay, dosageStrength: sp.dosageStrength as "single" | "double" | "triple" }));
      // Independent copies: controls may edit schedule objects; the initial snapshot must stay immutable.
      setInitialSelections({ flockId: flock.id, vaccinationSchedules: vaccinationSchedules.map(v => ({ ...v })), stressPackSchedules: stressPackSchedules.map(v => ({ ...v })), selectedTemplateIds: [...selectedTemplateIds] });
      setAttachedCustomReminders(savedReminders.filter(reminder => reminder.templateId == null).map(reminder => ({
        id: reminder.id, title: reminder.title, dueDate: getFlockPlacementDate(reminder.dueDate), status: reminder.status,
      })));
      setFormData({
        flockNumber: flock.flockNumber,
        houseId: flock.houseId.toString(),
        feedingMethod: flock.feedingMethod ?? null,
        placementDate,
        initialCount: flock.initialCount.toString(),
        targetSlaughterWeight: flock.targetSlaughterWeight || "1.70",
        targetDeliveredWeight: flock.targetDeliveredWeight?.toString() || "",
        targetCatchingWeight: flock.targetCatchingWeight?.toString() || "",
        growingPeriod: flock.growingPeriod?.toString() || "42",
        weightUnit: flock.weightUnit || "kg",
        starterFeedType: flock.starterFeedType || "premium",
        starterToDay: flock.starterToDay?.toString() || "10",
        growerFeedType: flock.growerFeedType || "premium",
        growerFromDay: flock.growerFromDay?.toString() || "11",
        growerToDay: flock.growerToDay?.toString() || "24",
        finisherFeedType: flock.finisherFeedType || "premium",
        finisherFromDay: flock.finisherFromDay?.toString() || "25",
        ...hydrateFeedAllocationForm(flock),
        notes: flock.notes || "",
        vaccinationProtocol: "none",
        vaccinationSchedules,
        stressPackSchedules,
        selectedTemplateIds: [...selectedTemplateIds],
      });
      setEditLoadState("ready");
    } catch (error) {
      if (requestVersion !== editLoadVersion.current) return;
      setInitialSelections(null);
      setEditLoadState("error");
      toast.error(error instanceof Error && error.message.includes("placement") ? error.message : "Could not load saved reminders or health schedules. Saving is blocked; retry loading.");
    }
  };

  const getStatusBadge = (status: string) => {
    const variants: Record<string, "default" | "secondary" | "destructive" | "outline" | "warning" | "success"> = {
      planned: "outline",      // No color - neutral, waiting to start
      active: "warning",       // Amber/orange - in progress, requires attention
      completed: "success",    // Green - success, goal achieved
      cancelled: "destructive", // Red - terminated
    };
    return <Badge variant={variants[status] || "outline"}>{status}</Badge>;
  };

  const formatDate = (date: Date | string) => {
    try {
      return new Date(`${getFlockPlacementDate(date)}T00:00:00Z`).toLocaleDateString("en-ZA", {
        year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
      });
    } catch { return "Invalid placement date"; }
  };
  const calculateAge = (placementDate: Date | string) => {
    try { return getFlockAgeDays(placementDate, new Date(), companyTimezone); }
    catch { return "Invalid placement date"; }
  };

  if (flocksLoading) {
    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <div>
            <Skeleton className="h-8 w-48 mb-2" />
            <Skeleton className="h-4 w-64" />
          </div>
          <Skeleton className="h-10 w-32" />
        </div>
        <Card>
          <CardContent className="p-6">
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Flocks</h1>
          <p className="text-muted-foreground">Manage your broiler chicken flocks</p>
        </div>
        {user?.role !== "chicken_house_operator" && (
          <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) editLoadVersion.current++; setDialogOpen(open); }}>
            <DialogTrigger asChild>
              <Button onClick={() => { resetForm(); setEditMode(false); setEditingFlockId(null); setCopyMode(false); }}>
                <Plus className="mr-2 h-4 w-4" />
                Add Flock
              </Button>
            </DialogTrigger>
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <form onSubmit={handleSubmit}>
              <DialogHeader>
                <DialogTitle>
                  {editMode ? "Edit Flock" : copyMode ? "Copy Flock" : "Add New Flock"}
                </DialogTitle>
                <DialogDescription>
                  {editMode ? "Update flock settings" : copyMode ? "Create a copy with modified settings" : "Create a new broiler flock"}
                </DialogDescription>
              </DialogHeader>
              {editMode && editLoadState !== "ready" && (
                <div role="alert" className="py-3 text-sm">
                  {editLoadState === "error" ? "Saved reminders/health schedules could not be loaded. Saving is blocked." : "Loading saved reminders and health schedules…"}
                  {editLoadState === "error" && <Button type="button" variant="outline" onClick={() => {
                    const flock = flocks?.find(f => f.id === editingFlockId);
                    if (flock) return openEdit(flock);
                  }}>Retry loading saved schedules</Button>}
                </div>
              )}
              <fieldset disabled={editMode && editLoadState !== "ready"} className="grid gap-4 py-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="flockNumber">Flock Number *</Label>
                    <Input
                      id="flockNumber"
                      value={formData.flockNumber}
                      onChange={(e) => setFormData({ ...formData, flockNumber: e.target.value })}
                      placeholder="FL-2024-001"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="houseId">House *</Label>
                    <Select
                      value={formData.houseId}
                      onValueChange={(value) => setFormData({ ...formData, houseId: value })}
                      required
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select house" />
                      </SelectTrigger>
                      <SelectContent>
                        {houses?.map((house) => (
                          <SelectItem key={house.id} value={house.id.toString()}>
                            {house.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="placementDate">Placement Date *</Label>
                    <Input
                      id="placementDate"
                      type="date"
                      value={formData.placementDate}
                      onChange={(e) => setFormData({ ...formData, placementDate: e.target.value })}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="initialCount">Initial Bird Count *</Label>
                    <Input
                      id="initialCount"
                      type="number"
                      value={formData.initialCount}
                      onChange={(e) => setFormData({ ...formData, initialCount: e.target.value })}
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="weightUnit">Weight Unit</Label>
                    <Select
                      value={formData.weightUnit}
                      onValueChange={(value: "grams" | "kg") => setFormData({ ...formData, weightUnit: value })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="kg">Kilograms (kg)</SelectItem>
                        <SelectItem value="grams">Grams (g)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="growingPeriod">Growing Period (days)</Label>
                    <Input
                      id="growingPeriod"
                      type="number"
                      value={formData.growingPeriod}
                      onChange={(e) => setFormData({ ...formData, growingPeriod: e.target.value })}
                    />
                  </div>
                </div>

                {/* Target Weight with Shrinkage Compensation */}
                <div className="border-t pt-4 mt-2">
                  <h4 className="font-medium mb-2">Target Weight Planning</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Account for shrinkage (feed withdrawal, stress, transport) to ensure delivered weight meets contract requirements.
                  </p>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="targetDeliveredWeight">Target Delivered Weight (kg)</Label>
                      <Input
                        id="targetDeliveredWeight"
                        type="number"
                        step="0.001"
                        placeholder="e.g., 2.500"
                        value={formData.targetDeliveredWeight}
                        onChange={(e) => {
                          const delivered = parseFloat(e.target.value) || 0;
                          const catching = delivered / 0.945; // 5.5% shrinkage
                          setFormData({ 
                            ...formData, 
                            targetDeliveredWeight: e.target.value,
                            targetCatchingWeight: catching > 0 ? catching.toFixed(3) : ""
                          });
                        }}
                      />
                      <p className="text-xs text-muted-foreground">Weight at processor after shrinkage</p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="targetCatchingWeight">Target Catching Weight (kg)</Label>
                      <Input
                        id="targetCatchingWeight"
                        type="number"
                        step="0.001"
                        value={formData.targetCatchingWeight}
                        disabled
                        className="bg-muted"
                      />
                      <p className="text-xs text-muted-foreground">
                        Auto-calculated with 5.5% shrinkage buffer
                      </p>
                    </div>
                  </div>
                  {formData.targetDeliveredWeight && (
                    <div className="mt-2 p-2 bg-blue-50 dark:bg-blue-950 rounded text-sm">
                      <span className="font-medium">Shrinkage Buffer:</span> +
                      {formatWeight(parseFloat(formData.targetCatchingWeight) - parseFloat(formData.targetDeliveredWeight), formData.weightUnit)}
                      (accounts for feed withdrawal, catching stress, and transport loss)
                    </div>
                  )}
                </div>

                {/* Feed Planning Section */}
                <div className="border-t pt-4 mt-2">
                  <h4 className="font-medium mb-3">Feed Planning</h4>
                  <div className="space-y-2 mb-4">
                    <Label htmlFor="feedingMethod">Feeding method</Label>
                    <Select
                      value={formData.feedingMethod ?? "not_specified"}
                      onValueChange={value => setFormData({ ...formData, feedingMethod: value === "not_specified" ? null : value as FeedingMethod })}
                    >
                      <SelectTrigger id="feedingMethod" aria-describedby="feedingMethod-help"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="not_specified">Not specified</SelectItem>
                        {(Object.keys(feedingMethodLabels) as FeedingMethod[]).map(method => (
                          <SelectItem key={method} value={method}>{feedingMethodLabels[method]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p id="feedingMethod-help" className="text-xs text-muted-foreground">Current method only. Changing it does not change historical daily feed sources or consumption basis.</p>
                  </div>
                  
                  <div className="space-y-3">
                    {/* Starter Feed */}
                    <div className="grid grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label>Starter Feed Type</Label>
                        <Select
                          value={formData.starterFeedType}
                          onValueChange={(value: "premium" | "value" | "econo") => 
                            setFormData({ ...formData, starterFeedType: value })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="premium">Premium</SelectItem>
                            <SelectItem value="value">Value</SelectItem>
                            <SelectItem value="econo">Econo</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>From Day</Label>
                        <Input value="0" disabled />
                      </div>
                      <div className="space-y-2">
                        <Label>To Day</Label>
                        <Input
                          type="number"
                          value={formData.starterToDay}
                          onChange={(e) => {
                            const toDay = e.target.value;
                            setFormData({ 
                              ...formData, 
                              starterToDay: e.target.value,
                              growerFromDay: nextFeedDay(toDay, FLOCK_FORM_DEFAULTS.starterToDay)
                            });
                          }}
                        />
                      </div>
                    </div>

                    {/* Grower Feed */}
                    <div className="grid grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label>Grower Feed Type</Label>
                        <Select
                          value={formData.growerFeedType}
                          onValueChange={(value: "premium" | "value" | "econo") => 
                            setFormData({ ...formData, growerFeedType: value })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="premium">Premium</SelectItem>
                            <SelectItem value="value">Value</SelectItem>
                            <SelectItem value="econo">Econo</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>From Day</Label>
                        <Input value={formData.growerFromDay} disabled />
                      </div>
                      <div className="space-y-2">
                        <Label>To Day</Label>
                        <Input
                          type="number"
                          value={formData.growerToDay}
                          onChange={(e) => {
                            const toDay = e.target.value;
                            setFormData({ 
                              ...formData, 
                              growerToDay: e.target.value,
                              finisherFromDay: nextFeedDay(toDay, FLOCK_FORM_DEFAULTS.growerToDay)
                            });
                          }}
                        />
                      </div>
                    </div>

                    {/* Finisher Feed */}
                    <div className="grid grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label>Finisher Feed Type</Label>
                        <Select
                          value={formData.finisherFeedType}
                          onValueChange={(value: "premium" | "value" | "econo") => 
                            setFormData({ ...formData, finisherFeedType: value })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="premium">Premium</SelectItem>
                            <SelectItem value="value">Value</SelectItem>
                            <SelectItem value="econo">Econo</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>From Day</Label>
                        <Input value={formData.finisherFromDay} disabled />
                      </div>
                      <div className="space-y-2">
                        <Label>To Day</Label>
                        <Input value={formData.growingPeriod} disabled />
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
                    {feedAllocationFields.map((field, index) => (
                      <div className="space-y-2" key={field}>
                        <Label htmlFor={field}>{["Starter", "Grower", "Finisher"][index]} allocation (kg per bird)</Label>
                        <Input
                          id={field}
                          type="number"
                          step="0.001"
                          min="0"
                          max="999.999"
                          aria-describedby="feed-allocation-hint"
                          value={formData[field]}
                          onChange={(e) => setFormData({ ...formData, [field]: e.target.value })}
                        />
                      </div>
                    ))}
                  </div>
                  <p id="feed-allocation-hint" className="text-xs text-muted-foreground mt-2">{FEED_ALLOCATION_HINT}</p>
                </div>

                {/* Health Management Section */}
                <div className="border-t pt-4 mt-2">
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="font-medium">Health Management</h4>
                    <div className="flex gap-2">
                      {protocolTemplates && protocolTemplates.length > 0 && (
                        <Select onValueChange={(value) => handleLoadProtocolTemplate(parseInt(value))}>
                          <SelectTrigger className="w-[180px] h-8 text-xs">
                            <SelectValue placeholder="Load Protocol..." />
                          </SelectTrigger>
                          <SelectContent>
                            {protocolTemplates.map((template) => (
                              <SelectItem key={template.id} value={template.id.toString()}>
                                {template.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-xs"
                        onClick={() => setSaveProtocolDialogOpen(true)}
                        disabled={formData.vaccinationSchedules.length === 0 && formData.stressPackSchedules.length === 0}
                      >
                        Save as Template
                      </Button>
                    </div>
                  </div>
                  
                  {/* Vaccination Schedule */}
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label>Vaccination Schedule</Label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            if (!vaccines || vaccines.length === 0) {
                              toast.error("No vaccines available. Please add vaccines in Health Management first.");
                              return;
                            }
                            setFormData({
                              ...formData,
                              vaccinationSchedules: [
                                ...formData.vaccinationSchedules,
                                { vaccineId: vaccines[0].id, scheduledDay: 1 }
                              ]
                            });
                          }}
                        >
                          <Plus className="h-3 w-3 mr-1" />
                          Add Vaccine
                        </Button>
                      </div>
                      
                      {(!vaccines || vaccines.length === 0) ? (
                        <p className="text-xs text-muted-foreground">
                          No vaccines configured. <a href="/health" className="text-primary underline">Add vaccines in Health Management</a> first.
                        </p>
                      ) : formData.vaccinationSchedules.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No vaccines scheduled. Click "Add Vaccine" to schedule vaccinations.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {formData.vaccinationSchedules.map((schedule, index) => (
                            <div key={index} className="grid grid-cols-12 gap-2 items-end p-2 border rounded">
                              <div className="col-span-6 space-y-1">
                                <Label className="text-xs">Vaccine</Label>
                                <Select
                                  value={schedule.vaccineId.toString()}
                                  onValueChange={(value) => {
                                    const updated = [...formData.vaccinationSchedules];
                                    updated[index].vaccineId = parseInt(value);
                                    setFormData({ ...formData, vaccinationSchedules: updated });
                                  }}
                                >
                                  <SelectTrigger className="h-8">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {vaccines?.map((vaccine) => (
                                      <SelectItem key={vaccine.id} value={vaccine.id.toString()}>
                                        {vaccine.name} ({vaccine.diseaseType.replace(/_/g, ' ')})
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="col-span-4 space-y-1">
                                <Label className="text-xs">Day</Label>
                                <Input
                                  type="number"
                                  min="0"
                                  className="h-8"
                                  value={schedule.scheduledDay}
                                  onChange={(e) => {
                                    const updated = [...formData.vaccinationSchedules];
                                    updated[index].scheduledDay = parseInt(e.target.value) || 0;
                                    setFormData({ ...formData, vaccinationSchedules: updated });
                                  }}
                                />
                              </div>
                              <div className="col-span-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 w-full text-destructive hover:text-destructive"
                                  onClick={() => {
                                    setFormData({
                                      ...formData,
                                      vaccinationSchedules: formData.vaccinationSchedules.filter((_, i) => i !== index)
                                    });
                                  }}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      
                      {/* Quick Protocol Buttons */}
                      <div className="flex gap-2 pt-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="text-xs"
                          onClick={() => {
                            // Apply standard protocol from available vaccines
                            if (!vaccines || vaccines.length === 0) {
                              toast.error("No vaccines available");
                              return;
                            }
                            const ndVaccine = vaccines.find(v => v.diseaseType === 'newcastle_disease');
                            const ibVaccine = vaccines.find(v => v.diseaseType === 'infectious_bronchitis');
                            const gumboroVaccine = vaccines.find(v => v.diseaseType === 'gumboro');
                            
                            const schedules: Array<{ vaccineId: number; scheduledDay: number }> = [];
                            if (ndVaccine) {
                              schedules.push({ vaccineId: ndVaccine.id, scheduledDay: 1 });
                              schedules.push({ vaccineId: ndVaccine.id, scheduledDay: 7 });
                              schedules.push({ vaccineId: ndVaccine.id, scheduledDay: 21 });
                            }
                            if (ibVaccine) {
                              schedules.push({ vaccineId: ibVaccine.id, scheduledDay: 1 });
                              schedules.push({ vaccineId: ibVaccine.id, scheduledDay: 14 });
                            }
                            if (gumboroVaccine) {
                              schedules.push({ vaccineId: gumboroVaccine.id, scheduledDay: 14 });
                              schedules.push({ vaccineId: gumboroVaccine.id, scheduledDay: 28 });
                            }
                            
                            if (schedules.length === 0) {
                              toast.error("No matching vaccines found for standard protocol. Please add ND, IB, and Gumboro vaccines.");
                              return;
                            }
                            
                            setFormData({ ...formData, vaccinationSchedules: schedules });
                            toast.success(`Applied standard protocol with ${schedules.length} vaccinations`);
                          }}
                        >
                          Apply Standard Protocol
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-xs"
                          onClick={() => setFormData({ ...formData, vaccinationSchedules: [] })}
                        >
                          Clear All
                        </Button>
                      </div>
                    </div>

                    {/* Stress Pack Scheduling */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label>Stress Pack Schedule</Label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setFormData({
                              ...formData,
                              stressPackSchedules: [
                                ...formData.stressPackSchedules,
                                { stressPackId: stressPacks?.[0]?.id || 1, startDay: 0, endDay: 3, dosageStrength: "single" }
                              ]
                            });
                          }}
                        >
                          <Plus className="h-3 w-3 mr-1" />
                          Add Stress Pack Period
                        </Button>
                      </div>
                      
                      {formData.stressPackSchedules.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No stress pack schedule. Click "Add Stress Pack Period" to add.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {formData.stressPackSchedules.map((schedule, index) => (
                            <div key={index} className="grid grid-cols-5 gap-2 items-end p-2 border rounded">
                              <div className="col-span-2 space-y-1">
                                <Label className="text-xs">Stress Pack</Label>
                                <Select
                                  value={schedule.stressPackId.toString()}
                                  onValueChange={(value) => {
                                    const updated = [...formData.stressPackSchedules];
                                    updated[index].stressPackId = parseInt(value);
                                    setFormData({ ...formData, stressPackSchedules: updated });
                                  }}
                                >
                                  <SelectTrigger className="h-8">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {stressPacks?.map((pack) => (
                                      <SelectItem key={pack.id} value={pack.id.toString()}>
                                        {pack.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Start Day</Label>
                                <Input
                                  type="number"
                                  className="h-8"
                                  value={schedule.startDay}
                                  onChange={(e) => {
                                    const updated = [...formData.stressPackSchedules];
                                    updated[index].startDay = parseInt(e.target.value);
                                    setFormData({ ...formData, stressPackSchedules: updated });
                                  }}
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">End Day</Label>
                                <Input
                                  type="number"
                                  className="h-8"
                                  value={schedule.endDay}
                                  onChange={(e) => {
                                    const updated = [...formData.stressPackSchedules];
                                    updated[index].endDay = parseInt(e.target.value);
                                    setFormData({ ...formData, stressPackSchedules: updated });
                                  }}
                                />
                              </div>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8"
                                onClick={() => {
                                  const updated = formData.stressPackSchedules.filter((_, i) => i !== index);
                                  setFormData({ ...formData, stressPackSchedules: updated });
                                }}
                              >
                                Remove
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Reminder Templates */}
                    <div className="space-y-2 mt-4">
                      <Label>Reminder Templates</Label>
                      {editMode && attachedCustomReminders.length > 0 && (
                        <div className="rounded border p-2 text-xs" aria-label="Attached custom reminders">
                          <p className="font-medium">Attached custom / non-template reminders (preserved)</p>
                          {attachedCustomReminders.map(reminder => <p key={reminder.id}>{reminder.title} — {reminder.dueDate} ({reminder.status})</p>)}
                          <p>These are not template selections. Their fixed dates and history are retained.</p>
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground mb-2">
                        Select reminder templates to apply to this flock. Reminders will be created based on the placement date.
                      </p>
                      {reminderTemplates && reminderTemplates.length > 0 ? (
                        <div className="space-y-2 max-h-48 overflow-y-auto border rounded p-2">
                          {reminderTemplates.map((template) => (
                            <div key={template.id} className="flex items-start space-x-2">
                              <Checkbox
                                id={`template-${template.id}`}
                                checked={formData.selectedTemplateIds.includes(template.id)}
                                onCheckedChange={(checked) => {
                                  if (checked) {
                                    setFormData({
                                      ...formData,
                                      selectedTemplateIds: [...formData.selectedTemplateIds, template.id]
                                    });
                                  } else {
                                    setFormData({
                                      ...formData,
                                      selectedTemplateIds: formData.selectedTemplateIds.filter(id => id !== template.id)
                                    });
                                  }
                                }}
                              />
                              <label htmlFor={`template-${template.id}`} className="text-sm flex-1 cursor-pointer">
                                <span className="font-medium">{template.name}</span>
                                {template.description && (
                                  <span className="text-muted-foreground ml-2">- {template.description}</span>
                                )}
                                <span className="text-xs text-muted-foreground block mt-0.5">
                                  Day {template.dayOffset} • {template.priority} priority
                                </span>
                              </label>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          No reminder templates available. Create templates in Reminder Templates page.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="notes">Notes</Label>
                  <Textarea
                    id="notes"
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    rows={3}
                  />
                </div>
              </fieldset>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => { editLoadVersion.current++; setDialogOpen(false); }}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createFlock.isPending || updateFlock.isPending || (editMode && editLoadState !== "ready")}>
                  {editMode 
                    ? (updateFlock.isPending ? "Updating..." : "Update Flock")
                    : (createFlock.isPending ? "Creating..." : "Create Flock")
                  }
                </Button>
              </DialogFooter>
            </form>
            </DialogContent>
          </Dialog>
        )}
        </div>

      {flocks && flocks.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Activity className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">No flocks found</h3>
            <p className="text-muted-foreground mb-4">Get started by creating your first flock</p>
            <Button onClick={() => { resetForm(); setEditMode(false); setEditingFlockId(null); setCopyMode(false); setDialogOpen(true); }}>
              <Plus className="mr-2 h-4 w-4" />
              Add Flock
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>All Flocks</CardTitle>
            <CardDescription>View and manage your broiler flocks</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Flock Number</TableHead>
                  <TableHead>House</TableHead>
                  <TableHead>Placement Date</TableHead>
                  <TableHead>Age (days)</TableHead>
                  <TableHead>Bird Count</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Feeding method</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flocks?.map((flock) => {
                  const house = houses?.find((h) => h.id === flock.houseId);
                  return (
                    <TableRow key={flock.id}>
                      <TableCell className="font-medium">{flock.flockNumber}</TableCell>
                      <TableCell>{house?.name || "Unknown"}</TableCell>
                      <TableCell>{formatDate(flock.placementDate)}</TableCell>
                      <TableCell>{calculateAge(flock.placementDate)}</TableCell>
                      <TableCell>{flock.currentCount.toLocaleString()}</TableCell>
                      <TableCell>{getStatusBadge(flock.status)}</TableCell>
                      <TableCell><Badge variant="outline">{flock.feedingMethod == null ? "Not specified" : feedingMethodLabels[flock.feedingMethod]}</Badge></TableCell>
                      <TableCell className="text-right space-x-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setLocation(`/flocks/${flock.id}`)}
                        >
                          <Eye className="h-4 w-4 mr-1" />
                          View
                        </Button>
                        {user?.role !== "chicken_house_operator" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEdit(flock)}
                        >
                          <Edit className="h-4 w-4 mr-1" />
                          Edit
                          </Button>
                        )}
                        {user?.role !== "chicken_house_operator" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              editLoadVersion.current++;
                              setCopyMode(true);
                              setEditMode(false);
                              setEditingFlockId(null);
                              // Load flock data with new number
                              setFormData({
                                flockNumber: `${flock.flockNumber}-COPY`,
                                houseId: flock.houseId.toString(),
                                feedingMethod: flock.feedingMethod ?? null,
                                placementDate: "",
                                initialCount: flock.initialCount.toString(),
                                targetSlaughterWeight: flock.targetSlaughterWeight || "1.70",
                                targetDeliveredWeight: flock.targetDeliveredWeight?.toString() || "",
                                targetCatchingWeight: flock.targetCatchingWeight?.toString() || "",
                                growingPeriod: flock.growingPeriod?.toString() || "42",
                                weightUnit: flock.weightUnit || "kg",
                                starterFeedType: flock.starterFeedType || "premium",
                                starterToDay: flock.starterToDay?.toString() || "10",
                                growerFeedType: flock.growerFeedType || "premium",
                                growerFromDay: flock.growerFromDay?.toString() || "11",
                                growerToDay: flock.growerToDay?.toString() || "24",
                                finisherFeedType: flock.finisherFeedType || "premium",
                                finisherFromDay: flock.finisherFromDay?.toString() || "25",
                                ...hydrateFeedAllocationForm(flock),
                                notes: flock.notes || "",
                                vaccinationProtocol: "standard",
                                vaccinationSchedules: [],
                                stressPackSchedules: [],
                                selectedTemplateIds: [],
                              });
                              setDialogOpen(true);
                            }}
                          >
                            <Copy className="h-4 w-4 mr-1" />
                            Copy
                          </Button>
                        )}
                        {user?.role === "admin" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setDeletingFlockId(flock.id);
                              setDeleteDialogOpen(true);
                            }}
                          >
                            <Trash2 className="h-4 w-4 mr-1 text-destructive" />
                            Delete
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Flock</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this flock? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteDialogOpen(false);
                setDeletingFlockId(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteFlock.isPending}
              onClick={() => {
                if (deletingFlockId) {
                  deleteFlock.mutate({ id: deletingFlockId });
                }
              }}
            >
              {deleteFlock.isPending ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Save Protocol Template Dialog */}
      <Dialog open={saveProtocolDialogOpen} onOpenChange={setSaveProtocolDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save Health Protocol Template</DialogTitle>
            <DialogDescription>
              Save the current vaccination and stress pack schedule as a reusable template.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="protocolName">Template Name *</Label>
              <Input
                id="protocolName"
                placeholder="e.g., Standard Broiler Protocol"
                value={protocolTemplateName}
                onChange={(e) => setProtocolTemplateName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="protocolDescription">Description</Label>
              <Textarea
                id="protocolDescription"
                placeholder="Optional description of this protocol..."
                value={protocolTemplateDescription}
                onChange={(e) => setProtocolTemplateDescription(e.target.value)}
              />
            </div>
            <div className="text-sm text-muted-foreground">
              <p className="font-medium mb-1">This template will include:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>{formData.vaccinationSchedules.length} vaccination(s)</li>
                <li>{formData.stressPackSchedules.length} stress pack period(s)</li>
              </ul>
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setSaveProtocolDialogOpen(false);
                setProtocolTemplateName("");
                setProtocolTemplateDescription("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={createProtocolTemplate.isPending || !protocolTemplateName.trim()}
              onClick={handleSaveProtocolTemplate}
            >
              {createProtocolTemplate.isPending ? "Saving..." : "Save Template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
