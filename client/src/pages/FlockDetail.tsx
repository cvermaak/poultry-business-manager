import { useFinancialVisibility } from "@/hooks/useFinancialVisibility";
import { useAuth } from "@/_core/hooks/useAuth";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { trpc } from "@/lib/trpc";
import { Activity, Calendar, TrendingUp, AlertCircle, Plus, ArrowLeft, RefreshCw, Pencil, Trash2, ChevronDown } from "lucide-react";
import React, { useState } from "react";
import { useRoute, useLocation } from "wouter";
import { toast } from "sonner";
import { format } from "date-fns";
import { formatWeight, getWeightValue, getUnitLabel } from "@/lib/weightUtils";
import { formatRand } from "@/lib/format";
import { normalizeHealthRecordNotes } from "@/lib/health-record-notes";
import { PlanCatchDialog } from "@/components/PlanCatchDialog";
import { AuditTimestamp } from "@/components/AuditTimestamp";
import { DailyLossFields, DailyLossHistoryCells } from "@/components/DailyLossFields";
import { DailyRecordText } from "@/components/DailyRecordText";
import { FeedRecordingFields, feedingMethodLabels, feedSourceLabels, feedMeasurementLabels, type FeedSource, type FeedMeasurement } from "@/components/FeedRecordingFields";
import { buildDailyLossUpdate, emptyDailyLossForm, hydrateDailyLossForm, validateDailyLossForm } from "@/lib/daily-loss-form";
import { getFlockPlacementDate, getFlockAgeDays, getFlockRecordDay } from "@shared/flock-placement";
import { productionToday } from "@shared/production-report-dates";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Legend } from "recharts";
import { RossFlockPerformance } from "@/components/RossFlockPerformance";
import { formatStoredFeedAllocation, positiveNumber, storedCommercialTargetDifferencePct } from "@/lib/ross-flock-display";

export default function FlockDetail() {
  const { allowed } = useFinancialVisibility();
  const [, params] = useRoute("/flocks/:id");
  const [, setLocation] = useLocation();
  const flockId = params?.id ? parseInt(params.id) : 0;
  
  // Get tab from URL query parameter
  const urlParams = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const tabParam = urlParams.get('tab');
  const [activeTab, setActiveTab] = useState(tabParam || "daily");
  
  // Collapsible state for reminder templates
  const [templatesOpen, setTemplatesOpen] = useState(false);
  // Plan Catch dialog
  const [planCatchOpen, setPlanCatchOpen] = useState(false);
  
  const { user } = useAuth();
  const utils = trpc.useUtils();

  // Fetch flock data
  const { data: flock, isLoading: flockLoading } = trpc.flocks.getById.useQuery({ id: flockId });
  const { data: house } = trpc.houses.getById.useQuery({ id: flock?.houseId ?? 0 }, { enabled: !!flock?.houseId });
  const isRoss = house?.breed === 'ross_308';
  const legacyMetricsEnabled = !!house && !isRoss;
  const { data: dailyRecords } = trpc.flocks.getDailyRecords.useQuery({ flockId });
  const { data: healthRecords } = trpc.flocks.getHealthRecords.useQuery({ flockId });
  const { data: vaccinationSchedule } = trpc.flocks.getVaccinationSchedule.useQuery({ flockId });
  const { data: performanceMetrics, isLoading: metricsLoading, isError: metricsError } = trpc.flocks.getPerformanceMetrics.useQuery({ flockId });
  const { data: advancedGrowthMetrics } = trpc.flocks.getAdvancedGrowthMetrics.useQuery({ flockId }, { enabled: legacyMetricsEnabled });
  const { data: feedEfficiencyMetrics } = trpc.flocks.getFeedEfficiencyMetrics.useQuery({ flockId }, { enabled: legacyMetricsEnabled });
  const { data: targetGrowthCurve } = trpc.flocks.getTargetGrowthCurve.useQuery({ 
    flockId, 
    startDay: 0, 
    endDay: flock?.growingPeriod || 42 
  }, { enabled: legacyMetricsEnabled });
  const { data: vaccinationSchedules } = trpc.flocks.getVaccinationSchedules.useQuery({ flockId });
  const { data: stressPackSchedules } = trpc.flocks.getStressPackSchedules.useQuery({ flockId });
  const { data: preTransportProtocols = [] } = trpc.health.listPreTransportProtocols.useQuery({ flockId });
  const { data: availableStressPacks = [] } = trpc.health.listStressPacks.useQuery();
  const { data: flockReminders } = trpc.reminders.list.useQuery({ flockId });
  const { data: allTemplates } = trpc.reminderTemplates.list.useQuery();
  const { data: appliedTemplates } = trpc.reminderTemplates.getAppliedTemplates.useQuery({ flockId });
  const { data: statusHistory } = trpc.flocks.getStatusHistory.useQuery({ flockId });
  const { data: activityLogs } = trpc.flocks.getActivityLogs.useQuery({ flockId });
  const { data: displaySettings, isError: timezoneError } = trpc.system.getDisplayTimezone.useQuery();
  const companyTimezone = displaySettings?.timezone || "Africa/Johannesburg";
  const companyToday = () => productionToday(companyTimezone);
  const { data: harvests } = trpc.harvest.getByFlock.useQuery({ flockId });
  const { data: catchPlan, refetch: refetchCatchPlan } = trpc.catch.getCatchPlan.useQuery({ flockId });
  const addTemplate = trpc.reminderTemplates.addToFlock.useMutation();
  const removeTemplate = trpc.reminderTemplates.removeFromFlock.useMutation();
  const syncFromTemplate = trpc.reminders.syncFromTemplate.useMutation();

  const invalidateDailyRecordCaches = () => {
    utils.flocks.getDailyRecords.invalidate({ flockId });
    utils.flocks.getById.invalidate({ id: flockId });
    utils.flocks.getPerformanceMetrics.invalidate({ flockId });
    utils.flocks.list.invalidate();
    utils.flocks.getAdvancedGrowthMetrics.invalidate({ flockId });
    utils.flocks.getFeedEfficiencyMetrics.invalidate({ flockId });
    utils.flocks.getActivityLogs.invalidate({ flockId });
    utils.operationsBoard.get.invalidate();
  };

  // Mutations
  const createDailyRecord = trpc.flocks.createDailyRecord.useMutation({
    onSuccess: () => {
      invalidateDailyRecordCaches();
      toast.success("Daily record added successfully");
      setDailyRecordDialogOpen(false);
      resetDailyRecordForm();
    },
    onError: (error) => {
      toast.error(`Failed to add daily record: ${error.message}`);
    },
  });

  const updateDailyRecord = trpc.flocks.updateDailyRecord.useMutation({
    onSuccess: () => {
      invalidateDailyRecordCaches();
      toast.success("Daily record updated successfully");
      setEditDailyRecordDialogOpen(false);
      setEditingRecordId(null);
      resetDailyRecordForm();
    },
    onError: (error) => {
      toast.error(`Failed to update daily record: ${error.message}`);
    },
  });

  const deleteDailyRecord = trpc.flocks.deleteDailyRecord.useMutation({
    onSuccess: () => {
      invalidateDailyRecordCaches();
      toast.success("Daily record deleted successfully");
      setDeleteConfirmDialogOpen(false);
      setRecordToDelete(null);
    },
    onError: (error) => {
      toast.error(`Failed to delete daily record: ${error.message}`);
    },
  });

  const createHealthRecord = trpc.flocks.createHealthRecord.useMutation({
    onSuccess: () => {
      utils.flocks.getHealthRecords.invalidate({ flockId });
      toast.success("Health record added successfully");
      setHealthRecordDialogOpen(false);
      resetHealthRecordForm();
    },
    onError: (error) => {
      toast.error(`Failed to add health record: ${error.message}`);
    },
  });

  const updateHealthRecord = trpc.flocks.updateHealthRecord.useMutation({
    onSuccess: () => {
      utils.flocks.getHealthRecords.invalidate({ flockId });
      toast.success("Health record updated successfully");
      setHealthRecordDialogOpen(false);
      setEditingHealthRecordId(null);
      resetHealthRecordForm();
    },
    onError: (error) => {
      toast.error(`Failed to update health record: ${error.message}`);
    },
  });

  const createVaccination = trpc.flocks.createVaccinationSchedule.useMutation({
    onSuccess: () => {
      utils.flocks.getVaccinationSchedule.invalidate({ flockId });
      toast.success("Vaccination scheduled successfully");
      setVaccinationDialogOpen(false);
      resetVaccinationForm();
    },
    onError: (error) => {
      toast.error(`Failed to schedule vaccination: ${error.message}`);
    },
  });

  const updateVaccinationSchedule = trpc.flocks.updateVaccinationSchedule.useMutation({
    onSuccess: () => {
      utils.flocks.getVaccinationSchedules.invalidate({ flockId });
      utils.flocks.getActivityLogs.invalidate({ flockId });
      toast.success("Vaccination updated successfully");
      setVaccinationUpdateDialog({ open: false, scheduleId: null });
      setVaccinationUpdateForm({ actualDate: format(new Date(), "yyyy-MM-dd"), dosageUsed: "", notes: "" });
    },
    onError: (error) => {
      toast.error(`Failed to update vaccination: ${error.message}`);
    },
  });

  const administerStressPackSchedule = trpc.flocks.administerStressPackSchedule.useMutation({
    onSuccess: () => {
      utils.flocks.getStressPackSchedules.invalidate({ flockId });
      utils.flocks.getActivityLogs.invalidate({ flockId });
      toast.success("Stress-pack administration recorded successfully");
      closeStressPackAdministrationDialog();
    },
    onError: (error) => {
      toast.error(`Failed to record stress-pack administration: ${error.message}`);
    },
  });

  const createPreTransportProtocol = trpc.health.createPreTransportProtocol.useMutation({
    onSuccess: () => {
      utils.health.listPreTransportProtocols.invalidate({ flockId });
      utils.reminders.list.invalidate({ flockId });
      toast.success("Pre-transport protocol and reminders created");
      setPreTransportDialogOpen(false);
      setPreTransportForm(defaultPreTransportForm());
    },
    onError: (error) => toast.error(`Failed to create protocol: ${error.message}`),
  });

  const updatePreTransportProtocolStatus = trpc.health.updatePreTransportProtocolStatus.useMutation({
    onSuccess: () => {
      utils.health.listPreTransportProtocols.invalidate({ flockId });
      utils.reminders.list.invalidate({ flockId });
      toast.success("Pre-transport protocol updated");
    },
    onError: (error) => toast.error(`Failed to update protocol: ${error.message}`),
  });

  // Reminder update mutation
  const updateReminderStatus = trpc.reminders.updateStatus.useMutation({
    onSuccess: () => {
      utils.reminders.list.invalidate({ flockId });
      toast.success("Reminder updated successfully");
      setReminderActionDialog({ open: false, reminderId: null, action: null });
      setReminderActionNotes("");
    },
    onError: (error) => {
      toast.error(`Failed to update reminder: ${error.message}`);
    },
  });

  // Create manual reminder mutation
  const createManualReminder = trpc.reminders.create.useMutation({
    onSuccess: () => {
      utils.reminders.list.invalidate({ flockId });
      toast.success("Reminder created successfully");
      setManualReminderDialogOpen(false);
      setManualReminderForm({
        reminderType: "routine_task",
        title: "",
        description: "",
        dueDate: format(new Date(), "yyyy-MM-dd"),
        priority: "medium",
      });
    },
    onError: (error) => {
      toast.error(`Failed to create reminder: ${error.message}`);
    },
  });

  // Dialog states
  const [dailyRecordDialogOpen, setDailyRecordDialogOpen] = useState(false);
  const [editDailyRecordDialogOpen, setEditDailyRecordDialogOpen] = useState(false);
  const [editingRecordId, setEditingRecordId] = useState<number | null>(null);
  const [deleteConfirmDialogOpen, setDeleteConfirmDialogOpen] = useState(false);
  const [recordToDelete, setRecordToDelete] = useState<{ id: number; dayNumber: number; date: string } | null>(null);
  const [healthRecordDialogOpen, setHealthRecordDialogOpen] = useState(false);
  const [editingHealthRecordId, setEditingHealthRecordId] = useState<number | null>(null);
  const [vaccinationDialogOpen, setVaccinationDialogOpen] = useState(false);
  const [vaccinationUpdateDialog, setVaccinationUpdateDialog] = useState<{ open: boolean; scheduleId: number | null }>({ open: false, scheduleId: null });
  const [stressPackAdministrationDialog, setStressPackAdministrationDialog] = useState<{ open: boolean; schedule: any | null }>({ open: false, schedule: null });
  const [reminderActionDialog, setReminderActionDialog] = useState<{ open: boolean; reminderId: number | null; action: "complete" | "dismiss" | null }>({ open: false, reminderId: null, action: null });
  const [reminderActionNotes, setReminderActionNotes] = useState("");
  const [manualReminderDialogOpen, setManualReminderDialogOpen] = useState(false);
  const [activityLogFilter, setActivityLogFilter] = useState<string>("all");
  const defaultPreTransportForm = () => ({
    collectionDate: format(new Date(), "yyyy-MM-dd"),
    collectionTime: "06:00",
    travelDurationHours: "2.00",
    feedWithdrawalHours: "8",
    stressPackId: "none",
    dosageStrength: "single" as "single" | "double" | "triple",
    notes: "",
  });
  const [preTransportDialogOpen, setPreTransportDialogOpen] = useState(false);
  const [preTransportForm, setPreTransportForm] = useState(defaultPreTransportForm);

  // Track previous feed type to detect transitions
  const [prevFeedType, setPrevFeedType] = useState<"starter" | "grower" | "finisher" | null>(null);

  // Breed-specific FCR benchmarks (Ross 308 / Cobb 500 / Arbor Acres)
  // Sources: breed management guides and SA Poultry Association benchmarks
  const BREED_FCR_BENCHMARKS: Record<string, { starter: number; grower: number; finisher: number }> = {
    ross_308:    { starter: 1.05, grower: 1.45, finisher: 1.70 },
    cobb_500:    { starter: 1.08, grower: 1.48, finisher: 1.72 },
    arbor_acres: { starter: 1.10, grower: 1.50, finisher: 1.75 },
  };
  const breedKey = (house?.breed ?? "ross_308") as string;
  const breedLabel = breedKey === "ross_308" ? "Ross 308" : breedKey === "cobb_500" ? "Cobb 500" : "Arbor Acres";
  const fcrBenchmarks = BREED_FCR_BENCHMARKS[breedKey] ?? BREED_FCR_BENCHMARKS["ross_308"]!;

  // Form states for daily record
  const [dailyLossForm, setDailyLossForm] = useState(emptyDailyLossForm);
  const [dailyRecordForm, setDailyRecordForm] = useState({
    recordDate: companyToday(),
    dayNumber: 0,
    feedConsumed: 0,
    feedType: "starter" as "starter" | "grower" | "finisher",
    feedSources: null as FeedSource[] | null,
    feedMeasurement: null as FeedMeasurement | null,
    waterConsumed: 0,
    averageWeight: 0,
    weightSamples: "",
    temperature: 0,
    humidity: 0,
    notes: "",
  });

  // Form states for health record
  const [healthRecordForm, setHealthRecordForm] = useState({
    recordDate: format(new Date(), "yyyy-MM-dd"),
    recordType: "observation" as "observation" | "treatment" | "veterinary_visit" | "medication" | "other",
    description: "",
    treatment: "",
    medication: "",
    dosage: "",
    veterinarianName: "",
    cost: 0,
    notes: "",
  });

  // Form states for vaccination
  const [vaccinationForm, setVaccinationForm] = useState({
    vaccineName: "",
    scheduledDate: format(new Date(), "yyyy-MM-dd"),
    scheduledDayNumber: 1,
    dosage: "",
    administrationMethod: "",
    notes: "",
  });

  // Form states for vaccination update
  const [vaccinationUpdateForm, setVaccinationUpdateForm] = useState({
    actualDate: format(new Date(), "yyyy-MM-dd"),
    dosageUsed: "",
    notes: "",
  });

  // Form states for confirmed stress-pack administration
  const [stressPackAdministrationForm, setStressPackAdministrationForm] = useState({
    administeredAt: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
    quantityUsed: "",
    notes: "",
  });

  const openStressPackAdministrationDialog = (schedule: any) => {
    setStressPackAdministrationDialog({ open: true, schedule });
    setStressPackAdministrationForm({
      administeredAt: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
      quantityUsed: schedule.quantityUsed || "",
      notes: schedule.notes || "",
    });
  };

  const closeStressPackAdministrationDialog = () => {
    setStressPackAdministrationDialog({ open: false, schedule: null });
    setStressPackAdministrationForm({
      administeredAt: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
      quantityUsed: "",
      notes: "",
    });
  };

  // Form states for manual reminder creation
  const [manualReminderForm, setManualReminderForm] = useState({
    reminderType: "routine_task" as "vaccination" | "feed_transition" | "house_preparation" | "environmental_check" | "routine_task" | "milestone" | "biosecurity" | "performance_alert" | "house_light_timing",
    title: "",
    description: "",
    dueDate: format(new Date(), "yyyy-MM-dd"),
    priority: "medium" as "urgent" | "high" | "medium" | "low",
  });

  const resetDailyRecordForm = () => {
    setDailyLossForm(emptyDailyLossForm());
    const today = new Date();
    let calculatedDayNumber: number;
    try { calculatedDayNumber = getFlockAgeDays(flock!.placementDate, today, companyTimezone); }
    catch { toast.error("Invalid flock placement date. Correct it before adding daily records."); return; }
    setDailyRecordForm({
      recordDate: productionToday(companyTimezone, today),
      dayNumber: Math.max(0, calculatedDayNumber),
      feedConsumed: 0,
      feedType: "starter",
      feedSources: null,
      feedMeasurement: null,
      waterConsumed: 0,
      averageWeight: 0,
      weightSamples: "",
      temperature: 0,
      humidity: 0,
      notes: "",
    });
  };

  const resetHealthRecordForm = () => {
    setHealthRecordForm({
      recordDate: format(new Date(), "yyyy-MM-dd"),
      recordType: "observation",
      description: "",
      treatment: "",
      medication: "",
      dosage: "",
      veterinarianName: "",
      cost: 0,
      notes: "",
    });
  };

  const resetVaccinationForm = () => {
    setVaccinationForm({
      vaccineName: "",
      scheduledDate: format(new Date(), "yyyy-MM-dd"),
      scheduledDayNumber: 1,
      dosage: "",
      administrationMethod: "",
      notes: "",
    });
  };

  const handleSubmitDailyRecord = () => {
    const validated = validateDailyLossForm(dailyLossForm);
    if (!validated.ok) {
      toast.error(validated.issue);
      return;
    }
    if (dailyLossForm.mode !== "create" || !validated.losses) {
      toast.error("Reopen Add Record to enter separately recorded losses.");
      return;
    }
    let recordDate: string;
    let dayNumber: number;
    try {
      recordDate = getFlockPlacementDate(dailyRecordForm.recordDate);
      dayNumber = getFlockRecordDay(flock!.placementDate, recordDate);
      if (dayNumber < 0) throw new Error("Record date cannot be before placement.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Invalid flock placement/record date."); return; }
    createDailyRecord.mutate({
      flockId,
      recordDate: new Date(`${recordDate}T00:00:00.000Z`),
      dayNumber,
      losses: validated.losses,
      feedConsumed: dailyRecordForm.feedConsumed,
      feedType: dailyRecordForm.feedType,
      feedSources: dailyRecordForm.feedSources,
      feedMeasurement: dailyRecordForm.feedMeasurement,
      waterConsumed: dailyRecordForm.waterConsumed || undefined,
      // Allow 0 to be sent explicitly (for days without weighing)
      averageWeight: dailyRecordForm.averageWeight,
      weightSamples: dailyRecordForm.weightSamples || undefined,
      temperature: dailyRecordForm.temperature || undefined,
      humidity: dailyRecordForm.humidity || undefined,
      notes: dailyRecordForm.notes || undefined,
    });
  };

  const handleEditDailyRecord = (record: typeof dailyRecords extends (infer T)[] | undefined ? T : never) => {
    if (!record) return;
    setEditingRecordId(record.id);
    setDailyLossForm(hydrateDailyLossForm(record));
    setDailyRecordForm({
      recordDate: getFlockPlacementDate(record.recordDate),
      dayNumber: record.dayNumber,
      feedConsumed: record.feedConsumed ? parseFloat(record.feedConsumed.toString()) : 0,
      feedType: (record.feedType as "starter" | "grower" | "finisher") || "starter",
      feedSources: record.feedSources == null ? null : [...record.feedSources],
      feedMeasurement: record.feedMeasurement ?? null,
      waterConsumed: record.waterConsumed ? parseFloat(record.waterConsumed.toString()) : 0,
      averageWeight: record.averageWeight ? parseFloat(record.averageWeight.toString()) : 0,
      weightSamples: record.weightSamples || "",
      temperature: record.temperature ? parseFloat(record.temperature.toString()) : 0,
      humidity: record.humidity ? parseFloat(record.humidity.toString()) : 0,
      notes: record.notes || "",
    });
    setEditDailyRecordDialogOpen(true);
  };

  const handleUpdateDailyRecord = () => {
    if (!editingRecordId) return;
    const lossUpdate = buildDailyLossUpdate(dailyLossForm);
    if (!lossUpdate.ok) {
      toast.error(lossUpdate.issue);
      return;
    }
    updateDailyRecord.mutate({
      id: editingRecordId,
      flockId,
      ...lossUpdate.fields,
      feedConsumed: dailyRecordForm.feedConsumed,
      feedType: dailyRecordForm.feedType,
      feedSources: dailyRecordForm.feedSources,
      feedMeasurement: dailyRecordForm.feedMeasurement,
      waterConsumed: dailyRecordForm.waterConsumed || undefined,
      // Allow 0 to be sent explicitly (for days without weighing)
      averageWeight: dailyRecordForm.averageWeight,
      weightSamples: dailyRecordForm.weightSamples || undefined,
      temperature: dailyRecordForm.temperature || undefined,
      humidity: dailyRecordForm.humidity || undefined,
      notes: dailyRecordForm.notes || undefined,
    });
  };

  const handleDeleteDailyRecord = (record: typeof dailyRecords extends (infer T)[] | undefined ? T : never) => {
    if (!record) return;
    setRecordToDelete({
      id: record.id,
      dayNumber: record.dayNumber,
      date: format(new Date(record.recordDate), "dd MMM yyyy"),
    });
    setDeleteConfirmDialogOpen(true);
  };

  const confirmDeleteDailyRecord = () => {
    if (!recordToDelete) return;
    deleteDailyRecord.mutate({ id: recordToDelete.id, flockId });
  };

  const handleSubmitHealthRecord = () => {
    createHealthRecord.mutate({
      flockId,
      recordDate: new Date(healthRecordForm.recordDate),
      recordType: healthRecordForm.recordType,
      description: healthRecordForm.description,
      treatment: healthRecordForm.treatment || undefined,
      medication: healthRecordForm.medication || undefined,
      dosage: healthRecordForm.dosage || undefined,
      veterinarianName: healthRecordForm.veterinarianName || undefined,
      ...(allowed ? { cost: healthRecordForm.cost || undefined } : {}),
      notes: normalizeHealthRecordNotes(healthRecordForm.notes),
    });
  };

  const handleSubmitVaccination = () => {
    createVaccination.mutate({
      flockId,
      vaccineName: vaccinationForm.vaccineName,
      scheduledDate: new Date(vaccinationForm.scheduledDate),
      scheduledDayNumber: vaccinationForm.scheduledDayNumber,
      dosage: vaccinationForm.dosage || undefined,
      administrationMethod: vaccinationForm.administrationMethod || undefined,
      notes: vaccinationForm.notes || undefined,
    });
  };

  if (flockLoading) {
    return (
      <div className="container py-8">
        <div className="flex items-center justify-center">
          <div className="text-muted-foreground">Loading flock details...</div>
        </div>
      </div>
    );
  }

  if (!flock) {
    return (
      <div className="container py-8">
        <div className="flex flex-col items-center justify-center gap-4">
          <AlertCircle className="h-12 w-12 text-muted-foreground" />
          <div className="text-xl font-semibold">Flock not found</div>
          <Button onClick={() => setLocation("/flocks")}>Back to Flocks</Button>
        </div>
      </div>
    );
  }

  let flockAgeDays: number;
  try { flockAgeDays = getFlockAgeDays(flock.placementDate, new Date(), companyTimezone); }
  catch { return <Alert variant="destructive"><AlertDescription>Invalid flock placement date. Correct the placement before adding daily records.</AlertDescription></Alert>; }
  const commercialPlan = { targetCatchingWeight: flock.targetCatchingWeight, targetDeliveredWeight: flock.targetDeliveredWeight, growingPeriod: flock.growingPeriod };
  const rossDisplayProps = { metrics: performanceMetrics?.rossMetrics, loading: metricsLoading, error: metricsError, commercialPlan };
  const rossPlanTargetsAvailable = positiveNumber(flock.targetCatchingWeight) !== null && positiveNumber(flock.targetDeliveredWeight) !== null && storedCommercialTargetDifferencePct(commercialPlan) !== null;

  // Prepare chart data - merge actual and target data
  // Treat weight of 0 as "not weighed" (null) so chart skips those days
  const actualData = dailyRecords?.map((record) => {
    const weight = record.averageWeight ? parseFloat(record.averageWeight.toString()) : 0;
    return {
      day: record.dayNumber,
      actualWeight: weight > 0 ? weight : null, // Only plot actual measurements, not zeros
      mortality: record.mortality,
      feed: record.feedConsumed ? parseFloat(record.feedConsumed.toString()) : 0,
    };
  }) || [];

  // Create a complete dataset combining actual and target data
  const maxDay = Math.max(
    ...(actualData.map(d => d.day)),
    ...(targetGrowthCurve?.map(d => d.day) || []),
    flock?.growingPeriod || 42
  );

  const chartData: Array<{
    day: number;
    actualWeight: number | null;
    targetWeight: number | null;
    farmTargetWeight: number | null;
    feed: number | null;
  }> = [];

  // Parse target weights if they exist
  const finalTargetCatchingWeight = flock?.targetCatchingWeight ? parseFloat(flock.targetCatchingWeight.toString()) : null;
  const growingPeriod = flock?.growingPeriod || 42;

  for (let day = 0; day <= maxDay; day++) {
    const actual = actualData.find(d => d.day === day);
    const target = targetGrowthCurve?.find(d => d.day === day);

    // Calculate farm target weight growth curve (catching weight with shrinkage buffer)
    const farmTargetWeightForDay = finalTargetCatchingWeight 
      ? (finalTargetCatchingWeight / growingPeriod) * day 
      : null;

    chartData.push({
      day,
      actualWeight: actual?.actualWeight || null,
      targetWeight: target?.targetWeight ?? null,
      farmTargetWeight: farmTargetWeightForDay,
      feed: actual?.feed || null,
    });
  }

  // Calculate performance status
  // Find the latest record that has an actual weight measurement (not null)
  const latestActual = [...actualData].reverse().find(d => d.actualWeight !== null);

  // Calculate projected catch date based on ADG
  let projectedCatchDay: number | null = null;
  if (finalTargetCatchingWeight && advancedGrowthMetrics && (advancedGrowthMetrics.avgDailyGain ?? 0) > 0 && latestActual) {
    const latestWeight = latestActual.actualWeight || 0;
    const latestDay = latestActual.day || 0;
    const remainingWeight = finalTargetCatchingWeight - latestWeight;
    const avgDailyGainKg = (advancedGrowthMetrics.avgDailyGain ?? 0) / 1000; // Convert grams to kg
    const daysToTarget = remainingWeight / avgDailyGainKg;
    projectedCatchDay = Math.round(latestDay + daysToTarget);
    
    // Ensure projected day is within reasonable range
    if (projectedCatchDay < latestDay || projectedCatchDay > growingPeriod + 14) {
      projectedCatchDay = null; // Invalid projection
    }
  }
  const performanceDeviation = latestActual && latestActual.actualWeight && targetGrowthCurve
    ? ((latestActual.actualWeight - (targetGrowthCurve.find(t => t.day === latestActual.day)?.targetWeight || 0)) / 
       (targetGrowthCurve.find(t => t.day === latestActual.day)?.targetWeight || 1)) * 100
    : 0;

  const getPerformanceStatus = (deviation: number) => {
    if (deviation >= 5) return { label: 'Ahead of Target', color: 'text-green-600', bgColor: 'bg-green-50' };
    if (deviation >= -5) return { label: 'On Track', color: 'text-blue-600', bgColor: 'bg-blue-50' };
    if (deviation > -10) return { label: 'Behind Target', color: 'text-yellow-600', bgColor: 'bg-yellow-50' };
    return { label: 'Critical - Action Required', color: 'text-red-600', bgColor: 'bg-red-50' };
  };

  const performanceStatus = getPerformanceStatus(performanceDeviation);

  const getStatusColor = (status: string): "default" | "secondary" | "destructive" | "outline" | "warning" | "success" => {
    switch (status) {
      case "active":
        return "warning"; // Amber/orange - in progress
      case "completed":
        return "success"; // Green - success
      case "planned":
        return "outline"; // No color - neutral
      case "cancelled":
        return "destructive"; // Red - terminated
      default:
        return "outline";
    }
  };

  return (
    <div className="container py-8">
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => setLocation("/flocks")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold">{flock.flockNumber}</h1>
            <p className="text-muted-foreground">Detailed flock tracking and management</p>
            <Badge variant="outline" className="mt-1">Feeding method: {flock.feedingMethod == null ? "Not specified" : feedingMethodLabels[flock.feedingMethod]}</Badge>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex flex-col items-end gap-1">
            <Badge variant={getStatusColor(flock.status)}>{flock.status}</Badge>
            {flock.statusChangedAt && (
              <span className="text-xs text-muted-foreground">
                {flock.isManualStatusChange ? 'Manual' : 'Auto'} • {format(new Date(flock.statusChangedAt), 'MMM d, yyyy')}
              </span>
            )}
          </div>
          <StatusChangeDialog flockId={flockId} currentStatus={flock.status} />
          {(flock.status === "active" || flock.status === "harvesting") && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPlanCatchOpen(true)}
              className="gap-1.5"
            >
              <Calendar className="h-4 w-4" />
              Plan Catch
            </Button>
          )}
        </div>
      </div>

      {/* Plan Catch Dialog */}
      {planCatchOpen && (!isRoss || rossPlanTargetsAvailable) && (
        <PlanCatchDialog
          open={planCatchOpen}
          onOpenChange={setPlanCatchOpen}
          flockId={flockId}
          flockNumber={flock.flockNumber}
          currentCount={flock.currentCount}
          targetCatchingWeight={isRoss ? positiveNumber(flock.targetCatchingWeight) ?? 0 : parseFloat(flock.targetCatchingWeight ?? "1.905")}
          targetDeliveredWeight={isRoss ? positiveNumber(flock.targetDeliveredWeight) ?? 0 : parseFloat(flock.targetDeliveredWeight ?? "1.800")}
          shrinkagePct={isRoss ? storedCommercialTargetDifferencePct(commercialPlan) ?? 0 : 5.5}
          onPlanSaved={() => {
            toast.success("Catch plan saved successfully");
            utils.catch.getCatchPlan.invalidate({ flockId });
          }}
        />
      )}
      {planCatchOpen && isRoss && !rossPlanTargetsAvailable && <Alert variant="destructive"><AlertDescription>Catch planning N/A — valid stored catching and delivered targets are required. No default weight or shrinkage is substituted. <Button variant="ghost" onClick={() => setPlanCatchOpen(false)}>Close</Button></AlertDescription></Alert>}

      {/* Performance Summary Cards */}
      {isRoss ? <RossFlockPerformance {...rossDisplayProps} section="summary" /> : (
      <div className="mb-6 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Age (Days)</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{flockAgeDays}</div>
            <p className="text-xs text-muted-foreground">
              {Math.max(0, (flock.growingPeriod ?? 42) - flockAgeDays)} days remaining
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Recorded-loss-based Count</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{flock.currentCount.toLocaleString()}</div>
            <p className="text-xs text-muted-foreground">
              Total losses (mortality & culls): {performanceMetrics?.mortalityRate || 0}%
            </p>
            <p className="text-xs text-muted-foreground">Not verified physical stock; harvest removals are not deducted.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Average Weight</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{performanceMetrics?.averageWeight || 0} kg</div>
            <p className="text-xs text-muted-foreground">
              Target: {performanceMetrics?.targetWeight || 0} kg
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">FCR</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{performanceMetrics?.fcr || 0}</div>
            <p className="text-xs text-muted-foreground">
              Feed consumed: {performanceMetrics?.totalFeedConsumed || 0} kg
            </p>
          </CardContent>
        </Card>
      </div>
      )}

      {/* Active Feed Phase Indicator */}
      {(() => {
        const currentDay = flockAgeDays;
        let activeFeedPhase: 'starter' | 'grower' | 'finisher' | null = null;
        let activeFeedType: string | null = null;
        
        // Determine active feed phase based on current day
        if (flock.starterFromDay !== null && flock.starterToDay !== null && 
            currentDay >= flock.starterFromDay && currentDay <= flock.starterToDay) {
          activeFeedPhase = 'starter';
          activeFeedType = flock.starterFeedType;
        } else if (flock.growerFromDay !== null && flock.growerToDay !== null && 
                   currentDay >= flock.growerFromDay && currentDay <= flock.growerToDay) {
          activeFeedPhase = 'grower';
          activeFeedType = flock.growerFeedType;
        } else if (flock.finisherFromDay !== null && flock.finisherToDay !== null && 
                   currentDay >= flock.finisherFromDay && currentDay <= flock.finisherToDay) {
          activeFeedPhase = 'finisher';
          activeFeedType = flock.finisherFeedType;
        }
        
        if (activeFeedPhase && activeFeedType) {
          const phaseColors = {
            starter: 'border-[rgb(242,195,0)] bg-[rgb(242,195,0)]/10',
            grower: 'border-[rgb(46,125,50)] bg-[rgb(46,125,50)]/10',
            finisher: 'border-[rgb(227,100,20)] bg-[rgb(227,100,20)]/10'
          };
          
          const phaseIcons = {
            starter: 'https://files.manuscdn.com/user_upload_by_module/session_file/310419663029451273/sJTLzPoUUvNmzXRW.png',
            grower: 'https://files.manuscdn.com/user_upload_by_module/session_file/310419663029451273/pqctXWATiQBxxzeQ.png',
            finisher: 'https://files.manuscdn.com/user_upload_by_module/session_file/310419663029451273/vZxdaFhchlZXJGgS.png'
          };
          
          return (
            <Card className={`mb-4 ${phaseColors[activeFeedPhase]}`}>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg flex items-center gap-3">
                  <img src={phaseIcons[activeFeedPhase]} alt={`${activeFeedPhase} phase`} className="h-12 w-auto" />
                  <span className="flex items-center">Active Feed Phase: {activeFeedPhase.charAt(0).toUpperCase() + activeFeedPhase.slice(1)}</span>
                </CardTitle>
                <CardDescription>
                  Currently feeding {activeFeedType?.charAt(0).toUpperCase() + activeFeedType?.slice(1)} quality feed
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-4 text-sm">
                  <div className={`p-2 rounded ${activeFeedPhase === 'starter' ? 'bg-white dark:bg-gray-800 font-semibold' : 'opacity-60'}`}>
                    <div className="text-xs text-muted-foreground">Starter</div>
                    <div className="font-medium">
                      {flock.starterFromDay !== null && flock.starterToDay !== null 
                        ? `Day ${flock.starterFromDay}-${flock.starterToDay}`
                        : 'Not set'}
                    </div>
                    {flock.starterFeedType && (
                      <div className="text-xs capitalize">{flock.starterFeedType}</div>
                    )}
                    <div className="text-xs text-muted-foreground">{formatStoredFeedAllocation(flock.starterAllocationKgPerBird)}</div>
                  </div>
                  <div className={`p-2 rounded ${activeFeedPhase === 'grower' ? 'bg-white dark:bg-gray-800 font-semibold' : 'opacity-60'}`}>
                    <div className="text-xs text-muted-foreground">Grower</div>
                    <div className="font-medium">
                      {flock.growerFromDay !== null && flock.growerToDay !== null 
                        ? `Day ${flock.growerFromDay}-${flock.growerToDay}`
                        : 'Not set'}
                    </div>
                    {flock.growerFeedType && (
                      <div className="text-xs capitalize">{flock.growerFeedType}</div>
                    )}
                    <div className="text-xs text-muted-foreground">{formatStoredFeedAllocation(flock.growerAllocationKgPerBird)}</div>
                  </div>
                  <div className={`p-2 rounded ${activeFeedPhase === 'finisher' ? 'bg-white dark:bg-gray-800 font-semibold' : 'opacity-60'}`}>
                    <div className="text-xs text-muted-foreground">Finisher</div>
                    <div className="font-medium">
                      {flock.finisherFromDay !== null && flock.finisherToDay !== null 
                        ? `Day ${flock.finisherFromDay}-${flock.finisherToDay}`
                        : 'Not set'}
                    </div>
                    {flock.finisherFeedType && (
                      <div className="text-xs capitalize">{flock.finisherFeedType}</div>
                    )}
                    <div className="text-xs text-muted-foreground">{formatStoredFeedAllocation(flock.finisherAllocationKgPerBird)}</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        }
        return null;
      })()}

      <Card className="mb-6">
        <CardHeader><CardTitle>Per-flock feed allocation (kg/bird)</CardTitle><CardDescription>Saved farm planning allocations — not biological intake objectives, actual consumption or automatic feed orders.</CardDescription></CardHeader>
        <CardContent><div className="grid gap-4 md:grid-cols-3">
          <div><p className="text-sm text-muted-foreground">Starter</p><p className="text-xl font-semibold">{formatStoredFeedAllocation(flock.starterAllocationKgPerBird)}</p></div>
          <div><p className="text-sm text-muted-foreground">Grower</p><p className="text-xl font-semibold">{formatStoredFeedAllocation(flock.growerAllocationKgPerBird)}</p></div>
          <div><p className="text-sm text-muted-foreground">Finisher</p><p className="text-xl font-semibold">{formatStoredFeedAllocation(flock.finisherAllocationKgPerBird)}</p></div>
        </div><p className="text-xs text-muted-foreground mt-3">All phases shown regardless of current age. Values remain kg/bird, including when weighing uses grams; unspecified values have no substituted defaults. Configure these per flock using Create or Edit in Flocks.</p></CardContent>
      </Card>

      {/* Ready for Harvest Indicator */}
      {isRoss ? <RossFlockPerformance {...rossDisplayProps} section="readiness" /> : (() => {
        const latestRecord = dailyRecords?.[dailyRecords.length - 1];
        const currentWeight = latestRecord?.averageWeight ? parseFloat(latestRecord.averageWeight.toString()) : 0;
        const targetDeliveredWeight = flock.targetDeliveredWeight ? parseFloat(flock.targetDeliveredWeight.toString()) : 0;
        const targetCatchingWeight = targetDeliveredWeight * 1.055; // 5.5% shrinkage buffer
        
        // Calculate ADG from daily records
        let adg = 50; // Default fallback
        if (dailyRecords && dailyRecords.length >= 2) {
          const recordsWithWeight = dailyRecords.filter(r => r.averageWeight && parseFloat(r.averageWeight.toString()) > 0);
          if (recordsWithWeight.length >= 2) {
            const firstRecord = recordsWithWeight[0];
            const lastRecord = recordsWithWeight[recordsWithWeight.length - 1];
            const weightGain = parseFloat(lastRecord.averageWeight!.toString()) - parseFloat(firstRecord.averageWeight!.toString());
            const daysDiff = lastRecord.dayNumber - firstRecord.dayNumber;
            if (daysDiff > 0) {
              adg = (weightGain * 1000) / daysDiff; // Convert kg to grams
            }
          }
        }
        
        if (currentWeight > 0 && targetDeliveredWeight > 0) {
          const weightProgress = (currentWeight / targetCatchingWeight) * 100;
          const isReadyForHarvest = weightProgress >= 95; // Ready when 95% or more of target
          const daysToTarget = isReadyForHarvest ? 0 : Math.ceil((targetCatchingWeight - currentWeight) / (adg / 1000));
          
          if (isReadyForHarvest || weightProgress >= 85) {
            return (
              <Card className={`mb-6 ${isReadyForHarvest ? 'border-green-500 bg-green-50 dark:bg-green-950' : 'border-orange-500 bg-orange-50 dark:bg-orange-950'}`}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    {isReadyForHarvest ? (
                      <>
                        <TrendingUp className="h-5 w-5 text-green-600" />
                        Ready for Harvest
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-5 w-5 text-orange-600" />
                        Approaching Target Weight
                      </>
                    )}
                  </CardTitle>
                  <CardDescription>
                    {isReadyForHarvest
                      ? 'Birds have reached target catching weight and are ready for harvest'
                      : `Birds are ${weightProgress.toFixed(1)}% of target weight`}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div>
                      <p className="text-sm text-muted-foreground">Current Weight</p>
                      <p className="text-2xl font-bold">{formatWeight(currentWeight, flock?.weightUnit)}</p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">Target Catching Weight</p>
                      <p className="text-2xl font-bold">{formatWeight(targetCatchingWeight, flock?.weightUnit)}</p>
                      <p className="text-xs text-muted-foreground">Includes 5.5% shrinkage buffer</p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">{isReadyForHarvest ? 'Action Required' : 'Estimated Days to Target'}</p>
                      <p className="text-2xl font-bold">{isReadyForHarvest ? 'Schedule Catch' : `~${daysToTarget} days`}</p>
                      {!isReadyForHarvest && (
                        <p className="text-xs text-muted-foreground">Based on current ADG: {adg.toFixed(1)}g/day</p>
                      )}
                    </div>
                  </div>
                  {isReadyForHarvest && (
                    <div className="mt-4">
                      <Button onClick={() => window.location.href = '/harvests'} className="w-full md:w-auto">
                        Record Harvest
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          }
        }
        return null;
      })()}

      {/* Tabbed Content */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="daily">Daily Records</TabsTrigger>
          <TabsTrigger value="growth">Growth Performance</TabsTrigger>
          <TabsTrigger value="health">Health Records</TabsTrigger>
          <TabsTrigger value="vaccination">Vaccinations</TabsTrigger>
          <TabsTrigger value="stress-packs">Stress Packs</TabsTrigger>
          <TabsTrigger value="harvests">Harvest Records</TabsTrigger>
          <TabsTrigger value="reminders">Reminders</TabsTrigger>
          <TabsTrigger value="status-history">Activity Log</TabsTrigger>
          <TabsTrigger value="catch-plan">Catch Plan</TabsTrigger>
        </TabsList>

        {/* Daily Records Tab */}
        <TabsContent value="daily" className="space-y-4">
          {/* Summary Cards */}
          {isRoss ? <RossFlockPerformance {...rossDisplayProps} section="daily" /> : <>
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Total losses (mortality & culls)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {dailyRecords?.reduce((sum, r) => sum + (r.mortality || 0), 0).toLocaleString() || 0}
                </div>
                <p className="text-xs text-muted-foreground">
                  {((dailyRecords?.reduce((sum, r) => sum + (r.mortality || 0), 0) || 0) / (flock?.initialCount || 1) * 100).toFixed(2)}% total loss rate
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Total Feed Consumed</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {dailyRecords?.reduce((sum, r) => sum + (r.feedConsumed ? parseFloat(r.feedConsumed.toString()) : 0), 0).toFixed(1) || 0} kg
                </div>
                <p className="text-xs text-muted-foreground">
                  {((dailyRecords?.reduce((sum, r) => sum + (r.feedConsumed ? parseFloat(r.feedConsumed.toString()) : 0), 0) || 0) / (flock?.currentCount || 1) * 1000).toFixed(0)}g per bird
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Latest Weight</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {performanceMetrics?.averageWeight && performanceMetrics.averageWeight > 0
                    ? formatWeight(performanceMetrics.averageWeight, flock?.weightUnit)
                    : "No data"}
                </div>
                <p className="text-xs text-muted-foreground">
                  {`Day ${flockAgeDays}`}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">FCR</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {performanceMetrics?.fcr && performanceMetrics.fcr > 0
                    ? performanceMetrics.fcr.toFixed(2)
                    : "N/A"}
                </div>
                <p className="text-xs text-muted-foreground">Feed Conversion Ratio</p>
              </CardContent>
            </Card>
          </div>

          {/* Enhanced Consumption Metrics */}
          {dailyRecords && dailyRecords.length > 0 && (() => {
            // Prepare data for consumption charts
            const consumptionData = dailyRecords
              .filter(r => r.feedConsumed || r.waterConsumed)
              .map(r => {
                const birdCount = flock.currentCount || 1;
                const feedKg = r.feedConsumed ? parseFloat(r.feedConsumed.toString()) : 0;
                const waterL = r.waterConsumed ? parseFloat(r.waterConsumed.toString()) : 0;
                
                return {
                  day: r.dayNumber,
                  date: new Date(r.recordDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
                  feedPerBird: (feedKg / birdCount * 1000), // grams per bird
                  waterPerBird: (waterL / birdCount * 1000), // ml per bird
                  feedTotal: feedKg,
                  waterTotal: waterL,
                  ratio: waterL > 0 && feedKg > 0 ? (waterL / feedKg).toFixed(2) : null
                };
              });
            
            // Calculate averages
            const avgFeedPerBird = consumptionData.length > 0 
              ? consumptionData.reduce((sum, d) => sum + d.feedPerBird, 0) / consumptionData.length 
              : 0;
            const avgWaterPerBird = consumptionData.length > 0 
              ? consumptionData.reduce((sum, d) => sum + d.waterPerBird, 0) / consumptionData.length 
              : 0;
            const avgRatio = consumptionData.filter(d => d.ratio !== null).length > 0
              ? consumptionData.filter(d => d.ratio !== null).reduce((sum, d) => sum + parseFloat(d.ratio!), 0) / consumptionData.filter(d => d.ratio !== null).length
              : 0;
            
            const totalWater = dailyRecords.reduce((sum, r) => sum + (r.waterConsumed ? parseFloat(r.waterConsumed.toString()) : 0), 0);
            
            // Detect consumption anomalies
            const alerts = [];
            
            // Check Feed:Water ratio
            if (avgRatio > 0 && (avgRatio < 1.8 || avgRatio > 2.2)) {
              alerts.push({
                type: 'ratio',
                severity: avgRatio < 1.5 || avgRatio > 2.5 ? 'high' : 'medium',
                title: 'Abnormal Feed:Water Ratio',
                message: `Current ratio is 1:${avgRatio.toFixed(1)}. Optimal range is 1:1.8 to 1:2.2. ${avgRatio < 1.8 ? 'Birds may be drinking too little water.' : 'Birds may be drinking excessive water, which could indicate heat stress or disease.'}`,
              });
            }
            
            // Check for sudden changes in consumption (compare last 3 days to previous average)
            if (consumptionData.length >= 5) {
              const recentData = consumptionData.slice(-3);
              const previousData = consumptionData.slice(0, -3);
              
              const recentAvgFeed = recentData.reduce((sum, d) => sum + d.feedPerBird, 0) / recentData.length;
              const previousAvgFeed = previousData.reduce((sum, d) => sum + d.feedPerBird, 0) / previousData.length;
              const feedChange = ((recentAvgFeed - previousAvgFeed) / previousAvgFeed) * 100;
              
              if (Math.abs(feedChange) > 20) {
                alerts.push({
                  type: 'feed',
                  severity: Math.abs(feedChange) > 30 ? 'high' : 'medium',
                  title: feedChange > 0 ? 'Sudden Increase in Feed Consumption' : 'Sudden Decrease in Feed Consumption',
                  message: `Feed consumption has ${feedChange > 0 ? 'increased' : 'decreased'} by ${Math.abs(feedChange).toFixed(1)}% in the last 3 days. ${feedChange < 0 ? 'This could indicate illness, heat stress, or feed quality issues.' : 'Monitor for signs of cold stress or increased activity.'}`,
                });
              }
              
              const recentAvgWater = recentData.reduce((sum, d) => sum + d.waterPerBird, 0) / recentData.length;
              const previousAvgWater = previousData.reduce((sum, d) => sum + d.waterPerBird, 0) / previousData.length;
              const waterChange = ((recentAvgWater - previousAvgWater) / previousAvgWater) * 100;
              
              if (Math.abs(waterChange) > 25) {
                alerts.push({
                  type: 'water',
                  severity: Math.abs(waterChange) > 40 ? 'high' : 'medium',
                  title: waterChange > 0 ? 'Sudden Increase in Water Consumption' : 'Sudden Decrease in Water Consumption',
                  message: `Water consumption has ${waterChange > 0 ? 'increased' : 'decreased'} by ${Math.abs(waterChange).toFixed(1)}% in the last 3 days. ${waterChange > 0 ? 'Check for heat stress, disease, or water system leaks.' : 'Check water system for blockages or freezing.'}`,
                });
              }
            }
            
            return (
              <div className="space-y-4 mt-4">
                {/* Consumption Alerts */}
                {alerts.length > 0 && (
                  <Card className="border-orange-500 bg-orange-50 dark:bg-orange-950">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-orange-700 dark:text-orange-300">
                        <AlertCircle className="h-5 w-5" />
                        Consumption Alerts ({alerts.length})
                      </CardTitle>
                      <CardDescription>Abnormal patterns detected in feed or water consumption</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {alerts.map((alert, idx) => (
                        <div key={idx} className={`p-3 rounded-lg ${
                          alert.severity === 'high' 
                            ? 'bg-red-100 dark:bg-red-950 border border-red-300 dark:border-red-700' 
                            : 'bg-yellow-100 dark:bg-yellow-950 border border-yellow-300 dark:border-yellow-700'
                        }`}>
                          <div className="flex items-start gap-2">
                            <AlertCircle className={`h-4 w-4 mt-0.5 ${
                              alert.severity === 'high' ? 'text-red-600 dark:text-red-400' : 'text-yellow-600 dark:text-yellow-400'
                            }`} />
                            <div className="flex-1">
                              <p className={`font-semibold text-sm ${
                                alert.severity === 'high' ? 'text-red-800 dark:text-red-200' : 'text-yellow-800 dark:text-yellow-200'
                              }`}>
                                {alert.title}
                              </p>
                              <p className={`text-sm mt-1 ${
                                alert.severity === 'high' ? 'text-red-700 dark:text-red-300' : 'text-yellow-700 dark:text-yellow-300'
                              }`}>
                                {alert.message}
                              </p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}
                
                {/* Consumption Trends Chart */}
                <Card>
                  <CardHeader>
                    <CardTitle>Feed & Water Consumption Trends</CardTitle>
                    <CardDescription>Daily consumption per bird over time</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="h-[300px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={consumptionData}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis 
                            dataKey="date" 
                            tick={{ fontSize: 12 }}
                          />
                          <YAxis 
                            yAxisId="left"
                            label={{ value: 'Feed (g/bird)', angle: -90, position: 'insideLeft' }}
                          />
                          <YAxis 
                            yAxisId="right"
                            orientation="right"
                            label={{ value: 'Water (ml/bird)', angle: 90, position: 'insideRight' }}
                          />
                          <Tooltip />
                          <Legend />
                          <Line 
                            yAxisId="left"
                            type="monotone" 
                            dataKey="feedPerBird" 
                            stroke="#f59e0b" 
                            name="Feed (g/bird)"
                            strokeWidth={2}
                          />
                          <Line 
                            yAxisId="right"
                            type="monotone" 
                            dataKey="waterPerBird" 
                            stroke="#3b82f6" 
                            name="Water (ml/bird)"
                            strokeWidth={2}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </CardContent>
                </Card>

                {/* Additional Metrics Cards */}
                <div className="grid gap-4 md:grid-cols-3">
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium">Avg Feed/Bird/Day</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold">{avgFeedPerBird.toFixed(1)}g</div>
                      <p className="text-xs text-muted-foreground">
                        Total: {dailyRecords.reduce((sum, r) => sum + (r.feedConsumed ? parseFloat(r.feedConsumed.toString()) : 0), 0).toFixed(1)} kg
                      </p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium">Avg Water/Bird/Day</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold">{avgWaterPerBird.toFixed(1)}ml</div>
                      <p className="text-xs text-muted-foreground">
                        Total: {totalWater.toFixed(1)} L
                      </p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium">Feed:Water Ratio</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold">
                        {avgRatio > 0 ? `1:${avgRatio.toFixed(1)}` : "N/A"}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {avgRatio >= 1.8 && avgRatio <= 2.2 
                          ? "✓ Optimal range" 
                          : avgRatio > 0 
                          ? "⚠ Outside optimal (1.8-2.2)" 
                          : "Record data to calculate"}
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </div>
            );
          })()}
          </>}

          {/* Add Record Button and Dialog */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Daily Records</CardTitle>
                <CardDescription>Track daily total losses, found dead, culls, feed consumption, and weight samples</CardDescription>
              </div>
              <Dialog open={dailyRecordDialogOpen} onOpenChange={(open) => {
                setDailyRecordDialogOpen(open);
                // Always clear loss state on Add open and dismissal, including after Edit.
                setDailyLossForm(emptyDailyLossForm());
                if (open) {
                  // Calculate day number when dialog opens
                  const today = new Date();
                  const calculatedDayNumber = getFlockAgeDays(flock.placementDate, today, companyTimezone);
                  // Detect last used feed type from existing records (sorted by day)
                  const sortedRecords = [...(dailyRecords ?? [])].sort((a, b) => a.dayNumber - b.dayNumber);
                  const lastFeedType = (sortedRecords[sortedRecords.length - 1]?.feedType ?? "starter") as "starter" | "grower" | "finisher";
                  setPrevFeedType(lastFeedType);
                  setDailyRecordForm(prev => ({
                    ...prev,
                    recordDate: productionToday(companyTimezone, today),
                    dayNumber: Math.max(0, calculatedDayNumber),
                    feedType: lastFeedType,
                    feedSources: null,
                    feedMeasurement: null,
                  }));
                }
              }}>
                <DialogTrigger asChild>
                  <Button>
                    <Plus className="h-4 w-4 mr-2" />
                    Add Record
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>Add Daily Record</DialogTitle>
                    <DialogDescription>
                      Record daily data for {flock?.flockNumber}. Day number is calculated automatically from placement date.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-4 py-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="recordDate">Record Date</Label>
                        <Input
                          id="recordDate"
                          type="date"
                          value={dailyRecordForm.recordDate}
                          onChange={(e) => {
                            const newDate = e.target.value;
                            try {
                              const dayNumber = getFlockRecordDay(flock.placementDate, newDate);
                              setDailyRecordForm({ ...dailyRecordForm, recordDate: newDate, dayNumber });
                            } catch {
                              setDailyRecordForm({ ...dailyRecordForm, recordDate: newDate });
                              toast.error("Invalid record date.");
                            }
                          }}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="dayNumber">Day Number</Label>
                        <Input
                          id="dayNumber"
                          type="number"
                          value={dailyRecordForm.dayNumber}
                          disabled
                          className="bg-muted"
                        />
                        <p className="text-xs text-muted-foreground">Auto-calculated from placement date</p>
                      </div>
                    </div>

                    <DailyLossFields
                      value={dailyLossForm}
                      onChange={setDailyLossForm}
                      currentCount={flock.currentCount}
                      idPrefix="add-losses"
                    />

                    <div className="border-t pt-4">
                      <h4 className="font-medium mb-3">Feed & Water Consumption</h4>
                      <div className="grid grid-cols-3 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="feedConsumed">Feed Consumed (kg)</Label>
                          <Input
                            id="feedConsumed"
                            type="number"
                            step="0.1"
                            min="0"
                            value={dailyRecordForm.feedConsumed}
                            disabled={dailyRecordForm.feedMeasurement === "unmeasured"}
                            aria-describedby="add-feed-measurement-help"
                            onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, feedConsumed: parseFloat(e.target.value) || 0 })}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="feedType">Feed Type</Label>
                          <Select
                            value={dailyRecordForm.feedType}
                            onValueChange={(value) => {
                              const newFeedType = value as "starter" | "grower" | "finisher";
                              setDailyRecordForm({ ...dailyRecordForm, feedType: newFeedType });
                            }}
                          >
                            <SelectTrigger id="feedType">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="starter">Starter</SelectItem>
                              <SelectItem value="grower">Grower</SelectItem>
                              <SelectItem value="finisher">Finisher</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="waterConsumed">Water Consumed (L)</Label>
                          <Input
                            id="waterConsumed"
                            type="number"
                            step="0.1"
                            min="0"
                            value={dailyRecordForm.waterConsumed}
                            onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, waterConsumed: parseFloat(e.target.value) || 0 })}
                          />
                        </div>
                      </div>
                      <FeedRecordingFields
                        value={dailyRecordForm}
                        onChange={patch => setDailyRecordForm(previous => ({ ...previous, ...patch }))}
                        idPrefix="add-feed"
                      />
                    </div>

                    {/* Transition-day weight prompt */}
                    {prevFeedType && dailyRecordForm.feedType !== prevFeedType && (
                      <Alert className="border-amber-400 bg-amber-50 dark:bg-amber-950/30">
                        <AlertCircle className="h-4 w-4 text-amber-600" />
                        <AlertDescription className="text-amber-800 dark:text-amber-300">
                          <strong>Feed type changed</strong> from <span className="capitalize">{prevFeedType}</span> to <span className="capitalize">{dailyRecordForm.feedType}</span>.
                          {" "}This is a transition day — please record a weight sample below so the phase FCR can be calculated accurately.
                        </AlertDescription>
                      </Alert>
                    )}

                    <div className="border-t pt-4">
                      <h4 className="font-medium mb-3">Weight Sampling</h4>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="averageWeight">Average Weight (kg)</Label>
                          <Input
                            id="averageWeight"
                            type="number"
                            step="0.001"
                            min="0"
                            value={dailyRecordForm.averageWeight === 0 ? "" : dailyRecordForm.averageWeight}
                            placeholder="Leave empty if not weighed"
                            onChange={(e) => {
                              const val = e.target.value;
                              setDailyRecordForm({ ...dailyRecordForm, averageWeight: val === "" ? 0 : parseFloat(val) });
                            }}
                          />
                          <p className="text-xs text-muted-foreground">Average from weight samples</p>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="weightSamples">Individual Weights (optional)</Label>
                          <Input
                            id="weightSamples"
                            placeholder="e.g., 1.2, 1.3, 1.25, 1.18"
                            value={dailyRecordForm.weightSamples}
                            onChange={(e) => {
                              const samples = e.target.value;
                              setDailyRecordForm({ ...dailyRecordForm, weightSamples: samples });
                              // Auto-calculate average if samples provided
                              const weights = samples.split(",").map(w => parseFloat(w.trim())).filter(w => !isNaN(w));
                              if (weights.length > 0) {
                                const avg = weights.reduce((a, b) => a + b, 0) / weights.length;
                                setDailyRecordForm(prev => ({ ...prev, weightSamples: samples, averageWeight: parseFloat(avg.toFixed(3)) }));
                              }
                            }}
                          />
                          <p className="text-xs text-muted-foreground">Comma-separated weights in kg</p>
                        </div>
                      </div>
                    </div>

                    <div className="border-t pt-4">
                      <h4 className="font-medium mb-3">Environmental Conditions</h4>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="temperature">Temperature (°C)</Label>
                          <Input
                            id="temperature"
                            type="number"
                            step="0.1"
                            value={dailyRecordForm.temperature}
                            onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, temperature: parseFloat(e.target.value) || 0 })}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="humidity">Humidity (%)</Label>
                          <Input
                            id="humidity"
                            type="number"
                            step="1"
                            min="0"
                            max="100"
                            value={dailyRecordForm.humidity}
                            onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, humidity: parseFloat(e.target.value) || 0 })}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="border-t pt-4">
                      <div className="space-y-2">
                        <Label htmlFor="notes">Notes (optional)</Label>
                        <Textarea
                          id="notes"
                          placeholder="Any observations or comments about today..."
                          value={dailyRecordForm.notes}
                          onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, notes: e.target.value })}
                          rows={2}
                        />
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => {
                      setDailyRecordDialogOpen(false);
                      setDailyLossForm(emptyDailyLossForm());
                    }}>Cancel</Button>
                    <Button onClick={handleSubmitDailyRecord} disabled={createDailyRecord.isPending || !validateDailyLossForm(dailyLossForm).ok}>
                      {createDailyRecord.isPending ? "Saving..." : "Save Record"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </CardHeader>
            <CardContent>
              {dailyRecords && dailyRecords.length > 0 ? (
                <div className="max-w-full overflow-x-auto [&>div]:overflow-visible" tabIndex={0} role="region" aria-label="Daily record history">
                  <Table className="min-w-[1900px] [&_th]:whitespace-nowrap [&_td]:align-top [&_td]:tabular-nums">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Day</TableHead>
                        <TableHead>Total losses</TableHead>
                        <TableHead>Found dead</TableHead>
                        <TableHead>Culls</TableHead>
                        <TableHead>Split status</TableHead>
                        <TableHead>Culling reason</TableHead>
                        <TableHead>Feed (kg)</TableHead>
                        <TableHead>Feed Type</TableHead>
                        <TableHead>Feed source(s)</TableHead>
                        <TableHead>Consumption basis</TableHead>
                        <TableHead>Water (L)</TableHead>
                        <TableHead>Avg Weight (kg)</TableHead>
                        <TableHead>Temp (°C)</TableHead>
                        <TableHead>Humidity (%)</TableHead>
                        <TableHead>Notes</TableHead>
                        <TableHead className="w-[80px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...dailyRecords].sort((a, b) => new Date(a.recordDate).getTime() - new Date(b.recordDate).getTime()).map((record) => (
                        <TableRow key={record.id}>
                          <TableCell className="whitespace-nowrap">{format(new Date(record.recordDate), "dd MMM yyyy")}</TableCell>
                          <TableCell className="whitespace-nowrap">{record.dayNumber}</TableCell>
                          <DailyLossHistoryCells record={record} />
                          <TableCell className="whitespace-nowrap">{record.feedMeasurement === "unmeasured" ? "Not measured" : record.feedConsumed ? parseFloat(record.feedConsumed.toString()).toFixed(1) : "-"}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="capitalize">{record.feedType || "-"}</Badge>
                          </TableCell>
                          <TableCell>{record.feedSources == null ? "Not specified" : record.feedSources.length === 0 ? "No sources selected" : record.feedSources.map(source => feedSourceLabels[source]).join(", ")}</TableCell>
                          <TableCell><Badge variant="outline">{record.feedMeasurement == null ? "Not specified (legacy)" : feedMeasurementLabels[record.feedMeasurement]}</Badge></TableCell>
                          <TableCell className="whitespace-nowrap">{record.waterConsumed ? parseFloat(record.waterConsumed.toString()).toFixed(1) : "-"}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {record.averageWeight && parseFloat(record.averageWeight.toString()) > 0 
                              ? parseFloat(record.averageWeight.toString()).toFixed(3) 
                              : "-"}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{record.temperature ? parseFloat(record.temperature.toString()).toFixed(1) : "-"}</TableCell>
                          <TableCell className="whitespace-nowrap">{record.humidity ? parseFloat(record.humidity.toString()).toFixed(0) : "-"}</TableCell>
                          <TableCell className="w-[240px] min-w-[240px] max-w-[240px]">
                            <div className="w-[216px]"><DailyRecordText text={record.notes} label={`Notes · Day ${record.dayNumber}`} emptyText="-" /></div>
                          </TableCell>
                          <TableCell>
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleEditDailyRecord(record)}
                                title="Edit record"
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleDeleteDailyRecord(record)}
                                title="Delete record"
                                className="text-destructive hover:text-destructive"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="text-center text-muted-foreground py-8">
                  <p>No daily records yet.</p>
                  <p className="text-sm mt-2">Click "Add Record" to start tracking daily data.</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Edit Daily Record Dialog */}
          <Dialog open={editDailyRecordDialogOpen} onOpenChange={(open) => {
            setEditDailyRecordDialogOpen(open);
            if (!open) {
              setEditingRecordId(null);
              resetDailyRecordForm();
            }
          }}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Edit Daily Record</DialogTitle>
                <DialogDescription>Update the daily record for Day {dailyRecordForm.dayNumber}</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Date</Label>
                    <Input type="date" value={dailyRecordForm.recordDate} disabled />
                  </div>
                  <div className="space-y-2">
                    <Label>Day Number</Label>
                    <Input type="number" value={dailyRecordForm.dayNumber} disabled />
                  </div>
                </div>
                <DailyLossFields
                  value={dailyLossForm}
                  onChange={setDailyLossForm}
                  currentCount={flock.currentCount}
                  idPrefix="edit-losses"
                />
                <div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-feedConsumed">Feed Consumed (kg)</Label>
                    <Input
                      id="edit-feedConsumed"
                      type="number"
                      step="0.1"
                      min="0"
                      value={dailyRecordForm.feedConsumed}
                      disabled={dailyRecordForm.feedMeasurement === "unmeasured"}
                      aria-describedby="edit-feed-measurement-help"
                      onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, feedConsumed: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-feedType">Feed Type</Label>
                    <Select
                      value={dailyRecordForm.feedType}
                      onValueChange={(value) => setDailyRecordForm({ ...dailyRecordForm, feedType: value as "starter" | "grower" | "finisher" })}
                    >
                      <SelectTrigger id="edit-feedType">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="starter">Starter</SelectItem>
                        <SelectItem value="grower">Grower</SelectItem>
                        <SelectItem value="finisher">Finisher</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-waterConsumed">Water Consumed (L)</Label>
                    <Input
                      id="edit-waterConsumed"
                      type="number"
                      step="0.1"
                      min="0"
                      value={dailyRecordForm.waterConsumed}
                      onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, waterConsumed: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                </div>
                <FeedRecordingFields
                  value={dailyRecordForm}
                  onChange={patch => setDailyRecordForm(previous => ({ ...previous, ...patch }))}
                  idPrefix="edit-feed"
                />
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-averageWeight">Average Weight (kg)</Label>
                    <Input
                      id="edit-averageWeight"
                      type="number"
                      step="0.001"
                      min="0"
                      value={dailyRecordForm.averageWeight === 0 ? "" : dailyRecordForm.averageWeight}
                      placeholder="Leave empty if not weighed"
                      onChange={(e) => {
                        const val = e.target.value;
                        setDailyRecordForm({ ...dailyRecordForm, averageWeight: val === "" ? 0 : parseFloat(val) });
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-weightSamples">Weight Samples</Label>
                    <Input
                      id="edit-weightSamples"
                      placeholder="e.g., 1.2, 1.3, 1.25"
                      value={dailyRecordForm.weightSamples}
                      onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, weightSamples: e.target.value })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit-temperature">Temperature (°C)</Label>
                    <Input
                      id="edit-temperature"
                      type="number"
                      step="0.1"
                      value={dailyRecordForm.temperature}
                      onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, temperature: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-humidity">Humidity (%)</Label>
                    <Input
                      id="edit-humidity"
                      type="number"
                      min="0"
                      max="100"
                      value={dailyRecordForm.humidity}
                      onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, humidity: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-notes">Notes</Label>
                  <Textarea
                    id="edit-notes"
                    placeholder="Any observations or notes..."
                    value={dailyRecordForm.notes}
                    onChange={(e) => setDailyRecordForm({ ...dailyRecordForm, notes: e.target.value })}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => {
                  setEditDailyRecordDialogOpen(false);
                  setEditingRecordId(null);
                  resetDailyRecordForm();
                }}>Cancel</Button>
                <Button onClick={handleUpdateDailyRecord} disabled={updateDailyRecord.isPending || !buildDailyLossUpdate(dailyLossForm).ok}>
                  {updateDailyRecord.isPending ? "Saving..." : "Save Changes"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Delete Confirmation Dialog */}
          <Dialog open={deleteConfirmDialogOpen} onOpenChange={setDeleteConfirmDialogOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete Daily Record</DialogTitle>
                <DialogDescription>
                  Are you sure you want to delete the daily record for Day {recordToDelete?.dayNumber} ({recordToDelete?.date})? This action cannot be undone.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDeleteConfirmDialogOpen(false)}>Cancel</Button>
                <Button variant="destructive" onClick={confirmDeleteDailyRecord} disabled={deleteDailyRecord.isPending}>
                  {deleteDailyRecord.isPending ? "Deleting..." : "Delete"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        {/* Growth Performance Tab */}
        <TabsContent value="growth" className="space-y-4">
          {isRoss ? <RossFlockPerformance {...rossDisplayProps} section="growth" /> : <>
          {/* Performance Status Card */}
          {latestActual && (
            <Card className={performanceStatus.bgColor}>
              <CardHeader>
                <CardTitle className={performanceStatus.color}>Performance Status: {performanceStatus.label}</CardTitle>
                <CardDescription>
                  Current deviation from target: {performanceDeviation.toFixed(1)}%
                  {latestActual && latestActual.actualWeight && (
                    <span className="ml-2">
                      (Day {latestActual.day}: {formatWeight(latestActual.actualWeight, flock?.weightUnit)} actual vs {formatWeight(targetGrowthCurve?.find(t => t.day === latestActual.day)?.targetWeight, flock?.weightUnit)} target)
                    </span>
                  )}
                </CardDescription>
              </CardHeader>
            </Card>
          )}

          {/* Advanced Growth Metrics Cards */}
          {advancedGrowthMetrics && (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Avg Daily Gain</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{advancedGrowthMetrics.avgDailyGain}g</div>
                  <p className="text-xs text-muted-foreground">Per day weight increase</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Uniformity Index</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {advancedGrowthMetrics.uniformityIndex !== null ? `${advancedGrowthMetrics.uniformityIndex}%` : "N/A"}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {advancedGrowthMetrics.uniformityIndex !== null 
                      ? advancedGrowthMetrics.uniformityIndex >= 85 ? "Excellent" : advancedGrowthMetrics.uniformityIndex >= 75 ? "Good" : "Needs improvement"
                      : "Need 3+ weight samples"}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Projected Weight</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{formatWeight(advancedGrowthMetrics.projectedFinalWeight, flock?.weightUnit)}</div>
                  <p className="text-xs text-muted-foreground">At day {flock?.growingPeriod || 42}</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">EPI Score</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{advancedGrowthMetrics.epi}</div>
                  <p className="text-xs text-muted-foreground">
                    {(advancedGrowthMetrics.epi ?? 0) >= 350 ? "Excellent" : (advancedGrowthMetrics.epi ?? 0) >= 300 ? "Good" : (advancedGrowthMetrics.epi ?? 0) >= 250 ? "Average" : "Below target"}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Livability</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{(advancedGrowthMetrics.livability ?? 0).toFixed(2)}%</div>
                  <p className="text-xs text-muted-foreground">Survival rate</p>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Feed Efficiency Metrics Cards */}
          {feedEfficiencyMetrics && (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Avg Feed/Bird</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{feedEfficiencyMetrics.avgFeedPerBird}g</div>
                  <p className="text-xs text-muted-foreground">Per day per bird</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Water:Feed Ratio</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{feedEfficiencyMetrics.avgWaterFeedRatio}:1</div>
                  <p className="text-xs text-muted-foreground">
                    {(feedEfficiencyMetrics.avgWaterFeedRatio ?? 0) >= 1.8 && (feedEfficiencyMetrics.avgWaterFeedRatio ?? 0) <= 2.2 ? "Normal range" : "Check water system"}
                  </p>
                </CardContent>
              </Card>
              {feedEfficiencyMetrics.feedTypePerformance.map((phase: any) => {
                const target = fcrBenchmarks[phase.feedType as keyof typeof fcrBenchmarks];
                const actual = parseFloat(phase.fcr);
                const hasActual = actual > 0 && phase.days > 0;
                // Lower FCR is better; green if ≤ target, amber within 10%, red if > 10% above
                const diff = hasActual ? actual - target : null;
                const statusColor = diff === null
                  ? "text-muted-foreground"
                  : diff <= 0
                    ? "text-green-600 dark:text-green-400"
                    : diff <= target * 0.10
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-red-600 dark:text-red-400";
                const statusLabel = diff === null
                  ? "No data yet"
                  : diff <= 0
                    ? `${Math.abs(diff).toFixed(3)} below target ✓`
                    : `${diff.toFixed(3)} above target`;
                return (
                  <Card key={phase.feedType}>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium capitalize">{phase.feedType} FCR</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className={`text-2xl font-bold ${hasActual ? statusColor : ""}`}>
                        {hasActual ? actual.toFixed(3) : "—"}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {hasActual ? `${phase.weightGain}g gain over ${phase.days} days` : "Awaiting data"}
                      </p>
                      <div className="mt-2 pt-2 border-t border-border/50">
                        <p className="text-xs text-muted-foreground">
                          {breedLabel} target: <span className="font-medium">{target.toFixed(2)}</span>
                        </p>
                        {hasActual && (
                          <p className={`text-xs font-medium mt-0.5 ${statusColor}`}>{statusLabel}</p>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Growth Performance</CardTitle>
              <CardDescription>Actual weight progression vs. industry standard target (Ross 308/Cobb 500 benchmark)</CardDescription>
            </CardHeader>
            <CardContent>
              {chartData.length > 0 ? (
                <ResponsiveContainer width="100%" height={450}>
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis 
                      dataKey="day" 
                      label={{ value: "Age (Days)", position: "insideBottom", offset: -5 }} 
                    />
                    <YAxis 
                      yAxisId="left" 
                      label={{ value: "Weight (kg)", angle: -90, position: "insideLeft" }} 
                      domain={[0, 'auto']}
                    />
                    <YAxis 
                      yAxisId="right" 
                      orientation="right" 
                      label={{ value: "Feed (kg)", angle: 90, position: "insideRight" }} 
                    />
                    <Tooltip 
                      formatter={(value: any, name: string) => {
                        if (name === "Actual Weight" || name === "Target Weight") {
                          return value ? formatWeight(parseFloat(value), flock?.weightUnit) : 'No data';
                        }
                        return value ? formatWeight(parseFloat(value), flock?.weightUnit, 2) : 'No data';
                      }}
                    />
                               {/* Target weight line (dashed) */}
                    <Line 
                      yAxisId="left" 
                      type="monotone" 
                      dataKey="targetWeight" 
                      stroke="#9ca3af" 
                      strokeWidth={2} 
                      strokeDasharray="5 5" 
                      name="Target Weight" 
                      dot={false}
                    />
                    {/* Farm Target Weight (orange dashed) - includes shrinkage buffer */}
                    {finalTargetCatchingWeight && (
                      <Line 
                        yAxisId="left" 
                        type="monotone" 
                        dataKey="farmTargetWeight" 
                        stroke="#f97316" 
                        strokeWidth={2} 
                        strokeDasharray="8 4" 
                        name="Farm Target Weight" 
                        dot={false}
                      />
                    )}
                    {/* Actual weight line (solid) */}
                    <Line 
                      yAxisId="left" 
                      type="monotone" 
                      dataKey="actualWeight" 
                      stroke="#16a34a" 
                      strokeWidth={3} 
                      name="Actual Weight" 
                      connectNulls={true}
                      dot={{ r: 4, fill: "#16a34a" }}
                    />
                    {/* Feed consumption line (right axis) */}
                    <Line 
                      yAxisId="right" 
                      type="monotone" 
                      dataKey="feed" 
                      stroke="#2563eb" 
                      strokeWidth={2} 
                      name="Feed Consumed" 
                      connectNulls={false}
                      dot={false}
                    />

                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-[450px] items-center justify-center text-muted-foreground">
                  No growth data available. Add daily records to see performance charts.
                </div>
              )}
              
              {/* Legend explanation */}
              <div className="mt-4 flex flex-wrap gap-4 text-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <div className="h-0.5 w-8 bg-green-600"></div>
                  <span>Actual Weight (your flock)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-0.5 w-8 border-t-2 border-dashed border-gray-400"></div>
                  <span>Industry Benchmark (Ross 308/Cobb 500)</span>
                </div>
                {finalTargetCatchingWeight && (
                  <div className="flex items-center gap-2">
                    <div className="h-0.5 w-8 border-t-2 border-dashed border-orange-500"></div>
                    <span>Farm Target Weight (pre-catch)</span>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <div className="h-0.5 w-8 bg-blue-600"></div>
                  <span>Daily Feed Consumption</span>
                </div>
              </div>
              
              {/* Projected catch date indicator */}
              {projectedCatchDay && finalTargetCatchingWeight && (
                <div className="mt-3 p-3 bg-green-50 dark:bg-green-950 rounded-md text-sm">
                  <p className="font-medium text-green-900 dark:text-green-100">📅 Projected Ready Date:</p>
                  <p className="mt-1 text-muted-foreground">
                    Based on current growth rate ({advancedGrowthMetrics?.avgDailyGain}g/day), 
                    birds are projected to reach target weight ({formatWeight(finalTargetCatchingWeight, flock?.weightUnit)}) 
                    on <span className="font-semibold text-foreground">Day {projectedCatchDay}</span>
                    {projectedCatchDay !== growingPeriod && (
                      <span className="ml-1">
                        ({projectedCatchDay < growingPeriod ? 'ahead of' : 'behind'} planned Day {growingPeriod})
                      </span>
                    )}
                  </p>
                </div>
              )}
              
              {/* Shrinkage explanation */}
              {finalTargetCatchingWeight && flock?.targetDeliveredWeight && (
                <div className="mt-3 p-3 bg-blue-50 dark:bg-blue-950 rounded-md text-sm">
                  <p className="font-medium">Weight Planning:</p>
                  <p className="mt-1 text-muted-foreground">
                    Farm target weight ({formatWeight(finalTargetCatchingWeight, flock?.weightUnit)}) includes a 5.5% shrinkage buffer 
                    to ensure delivered weight ({formatWeight(parseFloat(flock.targetDeliveredWeight.toString()), flock?.weightUnit)}) meets contract requirements 
                    after feed withdrawal, catching stress, and transport losses.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Daily Weight Gain (ADG) Trend Chart */}
          {advancedGrowthMetrics && advancedGrowthMetrics.adgData.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Daily Weight Gain Trend</CardTitle>
                <CardDescription>Average daily weight gain (grams per day) throughout the growing period</CardDescription>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={350}>
                  <LineChart data={advancedGrowthMetrics.adgData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis 
                      dataKey="day" 
                      label={{ value: "Age (Days)", position: "insideBottom", offset: -5 }} 
                    />
                    <YAxis 
                      label={{ value: "Daily Gain (g)", angle: -90, position: "insideLeft" }} 
                    />
                    <Tooltip 
                      formatter={(value: any) => `${value}g`}
                    />
                    <Legend />
                    <Line 
                      type="monotone" 
                      dataKey="dailyGain" 
                      stroke="#16a34a" 
                      strokeWidth={2} 
                      name="Daily Weight Gain" 
                      dot={{ r: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
                <div className="mt-4 text-sm text-muted-foreground">
                  <p>Average Daily Gain: <span className="font-semibold text-foreground">{advancedGrowthMetrics.avgDailyGain}g/day</span></p>
                  <p className="mt-1 text-xs">Industry benchmark: 50-60g/day for broilers</p>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Feed Efficiency Charts */}
          {feedEfficiencyMetrics && feedEfficiencyMetrics.feedIntakeData.length > 0 && (
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Daily Feed Intake per Bird</CardTitle>
                  <CardDescription>Feed consumption per bird per day (grams)</CardDescription>
                </CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={300}>
                    <LineChart data={feedEfficiencyMetrics.feedIntakeData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis 
                        dataKey="day" 
                        label={{ value: "Age (Days)", position: "insideBottom", offset: -5 }} 
                      />
                      <YAxis 
                        label={{ value: "Feed (g)", angle: -90, position: "insideLeft" }} 
                      />
                      <Tooltip 
                        formatter={(value: any) => `${value}g`}
                      />
                      <Legend />
                      <Line 
                        type="monotone" 
                        dataKey="feedPerBird" 
                        stroke="#2563eb" 
                        strokeWidth={2} 
                        name="Feed per Bird" 
                        dot={{ r: 2 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Water-to-Feed Ratio</CardTitle>
                  <CardDescription>Daily water consumption relative to feed (optimal: 1.8-2.0)</CardDescription>
                </CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={300}>
                    <LineChart data={feedEfficiencyMetrics.waterFeedRatioData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis 
                        dataKey="day" 
                        label={{ value: "Age (Days)", position: "insideBottom", offset: -5 }} 
                      />
                      <YAxis 
                        label={{ value: "Ratio", angle: -90, position: "insideLeft" }} 
                        domain={[0, 3]}
                      />
                      <Tooltip 
                        formatter={(value: any) => `${value}:1`}
                      />
                      <Legend />
                      <Line 
                        type="monotone" 
                        dataKey="ratio" 
                        stroke="#0891b2" 
                        strokeWidth={2} 
                        name="Water:Feed Ratio" 
                        dot={{ r: 2 }}
                      />
                      {/* Reference line for optimal range */}
                      <Line 
                        type="monotone" 
                        data={[{ day: 0, optimal: 1.9 }, { day: 42, optimal: 1.9 }]} 
                        dataKey="optimal" 
                        stroke="#22c55e" 
                        strokeWidth={1} 
                        strokeDasharray="5 5" 
                        name="Optimal (1.9)" 
                        dot={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                  <div className="mt-4 text-sm text-muted-foreground">
                    <p>Average Ratio: <span className="font-semibold text-foreground">{feedEfficiencyMetrics.avgWaterFeedRatio}:1</span></p>
                    <p className="mt-1 text-xs">Normal range: 1.8-2.2 (higher may indicate heat stress or water system issues)</p>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
          </>}
        </TabsContent>

        {/* Health Records Tab */}
        <TabsContent value="health" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Health Records</CardTitle>
                <CardDescription>Track treatments, observations, and veterinary visits</CardDescription>
              </div>
              <Button
                onClick={() => {
                  setEditingHealthRecordId(null);
                  setHealthRecordDialogOpen(true);
                  setHealthRecordForm({
                    recordDate: format(new Date(), "yyyy-MM-dd"),
                    recordType: "observation",
                    description: "",
                    treatment: "",
                    medication: "",
                    dosage: "",
                    veterinarianName: "",
                    cost: 0,
                    notes: "",
                  });
                }}
              >
                Add Health Record
              </Button>
            </CardHeader>
            <CardContent>
              {healthRecords && healthRecords.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Treatment</TableHead>
                      <TableHead>Medication</TableHead>
                      {allowed && (<TableHead>Cost</TableHead>)}
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {healthRecords.map((record: any) => (
                      <TableRow key={record.id}>
                        <TableCell className="font-medium">
                          {record.recordDate ? format(new Date(record.recordDate), 'dd MMM yyyy') : '-'}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="capitalize">
                            {record.recordType?.replace(/_/g, ' ')}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-xs truncate">{record.description}</TableCell>
                        <TableCell className="max-w-xs truncate">{record.treatment || '-'}</TableCell>
                        <TableCell>{record.medication || '-'}</TableCell>
                        {allowed && (<TableCell>{record.cost ? formatRand(parseFloat(record.cost)) : '-'}</TableCell>)}
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingHealthRecordId(record.id);
                              setHealthRecordDialogOpen(true);
                              setHealthRecordForm({
                                recordDate: record.recordDate ? format(new Date(record.recordDate), "yyyy-MM-dd") : format(new Date(), "yyyy-MM-dd"),
                                recordType: record.recordType,
                                description: record.description || "",
                                treatment: record.treatment || "",
                                medication: record.medication || "",
                                dosage: record.dosage || "",
                                veterinarianName: record.veterinarianName || "",
                                cost: parseFloat(record.cost) || 0,
                                notes: record.notes || "",
                              });
                            }}
                          >
                            View/Edit
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center text-muted-foreground py-8">
                  No health records yet. Click "Add Health Record" to create one.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Vaccinations Tab */}
        <TabsContent value="vaccination" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Vaccination Schedule</CardTitle>
              <CardDescription>Planned vaccinations for this flock based on selected protocol</CardDescription>
            </CardHeader>
            <CardContent>
              {vaccinationSchedules && vaccinationSchedules.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Day</TableHead>
                      <TableHead>Vaccine</TableHead>
                      <TableHead>Disease Type</TableHead>
                      <TableHead>Application Method</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actual Date</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {vaccinationSchedules.map((schedule: any) => (
                      <TableRow key={schedule.id}>
                        <TableCell className="font-medium">Day {schedule.scheduledDay}</TableCell>
                        <TableCell>{schedule.vaccine?.name || 'Unknown'}</TableCell>
                        <TableCell>
                          <Badge variant="outline">
                            {schedule.vaccine?.diseaseType?.replace(/_/g, ' ').toUpperCase() || 'N/A'}
                          </Badge>
                        </TableCell>
                        <TableCell className="capitalize">
                          {schedule.vaccine?.applicationMethod?.replace(/_/g, ' ') || 'N/A'}
                        </TableCell>
                        <TableCell>
                          <Badge 
                            variant={schedule.status === 'completed' ? 'default' : 
                                   schedule.status === 'missed' ? 'destructive' : 'secondary'}
                          >
                            {schedule.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {schedule.actualDate ? format(new Date(schedule.actualDate), 'dd MMM yyyy') : '-'}
                        </TableCell>
                        <TableCell className="text-right">
                          {schedule.status !== 'completed' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setVaccinationUpdateDialog({ open: true, scheduleId: schedule.id });
                                setVaccinationUpdateForm({
                                  actualDate: format(new Date(), "yyyy-MM-dd"),
                                  dosageUsed: schedule.vaccine?.dosage || "",
                                  notes: "",
                                });
                              }}
                            >
                              Mark Completed
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center text-muted-foreground py-8">
                  No vaccination schedule configured for this flock.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Stress Packs Tab */}
        <TabsContent value="stress-packs" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Stress Pack Administration</CardTitle>
              <CardDescription>Planned stress pack administration periods for this flock</CardDescription>
            </CardHeader>
            <CardContent>
              {stressPackSchedules && stressPackSchedules.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Stress Pack</TableHead>
                      <TableHead>Start Day</TableHead>
                      <TableHead>End Day</TableHead>
                      <TableHead>Duration</TableHead>
                      <TableHead>Dosage Strength</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Quantity Used</TableHead>
                      <TableHead>Recorded</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stressPackSchedules.map((schedule: any) => (
                      <TableRow key={schedule.id}>
                        <TableCell className="font-medium">
                          {schedule.stressPack?.name || `Stress Pack #${schedule.stressPackId}`}
                        </TableCell>
                        <TableCell>Day {schedule.startDay}</TableCell>
                        <TableCell>Day {schedule.endDay}</TableCell>
                        <TableCell>{schedule.endDay - schedule.startDay + 1} days</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="capitalize">
                            {schedule.dosageStrength}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge 
                            variant={schedule.status === 'completed' ? 'default' : 
                                   schedule.status === 'active' ? 'secondary' : 
                                   schedule.status === 'cancelled' ? 'destructive' : 'outline'}
                          >
                            {schedule.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {schedule.quantityUsed || '-'}
                        </TableCell>
                        <TableCell>
                          {schedule.administeredAt ? (
                            <div className="text-sm">
                              <div>{format(new Date(schedule.administeredAt), "dd MMM yyyy HH:mm")}</div>
                              <div className="text-muted-foreground">{schedule.administrator?.name || schedule.administrator?.email || "Recorded user"}</div>
                            </div>
                          ) : '-'}
                        </TableCell>
                        <TableCell className="text-right">
                          {schedule.status !== 'completed' && schedule.status !== 'cancelled' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                openStressPackAdministrationDialog(schedule);
                              }}
                            >
                              Record Administration
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center text-muted-foreground py-8">
                  No stress pack schedule configured for this flock.
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>Pre-Transport Protocol</CardTitle>
                <CardDescription>Plan stress support, feed withdrawal, and collection preparation. Saving a protocol creates linked flock reminders.</CardDescription>
              </div>
              <Button size="sm" onClick={() => setPreTransportDialogOpen(true)}><Plus className="mr-1 h-4 w-4" />Plan Collection</Button>
            </CardHeader>
            <CardContent>
              {preTransportProtocols.length ? (
                <Table>
                  <TableHeader><TableRow><TableHead>Collection</TableHead><TableHead>Travel</TableHead><TableHead>Withdrawal</TableHead><TableHead>Stress Support</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {preTransportProtocols.map((protocol: any) => (
                      <TableRow key={protocol.id}>
                        <TableCell>{protocol.collectionDate} at {protocol.collectionTime}</TableCell>
                        <TableCell>{protocol.travelDurationHours} h</TableCell>
                        <TableCell>{protocol.feedWithdrawalHours} h</TableCell>
                        <TableCell>{protocol.stressPackName || "General support"}</TableCell>
                        <TableCell><Badge variant={protocol.status === "completed" ? "default" : protocol.status === "cancelled" ? "destructive" : "outline"}>{protocol.status}</Badge></TableCell>
                        <TableCell className="text-right space-x-2">
                          {protocol.status === "planned" && <><Button variant="outline" size="sm" onClick={() => updatePreTransportProtocolStatus.mutate({ id: protocol.id, status: "completed" })}>Complete</Button><Button variant="outline" size="sm" onClick={() => updatePreTransportProtocolStatus.mutate({ id: protocol.id, status: "cancelled" })}>Cancel</Button></>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <p className="py-4 text-center text-sm text-muted-foreground">No collection protocol has been planned for this flock.</p>}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Reminders Tab */}
        <TabsContent value="reminders" className="space-y-4">
          {/* Create Manual Reminder Section */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Manual Reminders</CardTitle>
                <CardDescription>Create custom reminders for this flock</CardDescription>
              </div>
              <Dialog open={manualReminderDialogOpen} onOpenChange={setManualReminderDialogOpen}>
                <DialogTrigger asChild>
                  <Button>
                    <Plus className="h-4 w-4 mr-2" />
                    Create Reminder
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-2xl">
                  <DialogHeader>
                    <DialogTitle>Create Manual Reminder</DialogTitle>
                    <DialogDescription>
                      Add a custom reminder for {flock?.flockNumber}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-4 py-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="reminderType">Reminder Type</Label>
                        <select
                          id="reminderType"
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          value={manualReminderForm.reminderType}
                          onChange={(e) => setManualReminderForm({ ...manualReminderForm, reminderType: e.target.value as any })}
                        >
                          <option value="routine_task">Routine Task</option>
                          <option value="vaccination">Vaccination</option>
                          <option value="feed_transition">Feed Transition</option>
                          <option value="house_preparation">House Preparation</option>
                          <option value="environmental_check">Environmental Check</option>
                          <option value="milestone">Milestone</option>
                          <option value="biosecurity">Biosecurity</option>
                          <option value="performance_alert">Performance Alert</option>
                          <option value="house_light_timing">House Light Timing</option>
                        </select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="priority">Priority</Label>
                        <select
                          id="priority"
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                          value={manualReminderForm.priority}
                          onChange={(e) => setManualReminderForm({ ...manualReminderForm, priority: e.target.value as any })}
                        >
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                          <option value="urgent">Urgent</option>
                        </select>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="title">Title</Label>
                      <Input
                        id="title"
                        placeholder="e.g., Check water pressure"
                        value={manualReminderForm.title}
                        onChange={(e) => setManualReminderForm({ ...manualReminderForm, title: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="description">Description (Optional)</Label>
                      <textarea
                        id="description"
                        className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        placeholder="Additional details about this reminder..."
                        value={manualReminderForm.description}
                        onChange={(e) => setManualReminderForm({ ...manualReminderForm, description: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="dueDate">Due Date</Label>
                      <Input
                        id="dueDate"
                        type="date"
                        value={manualReminderForm.dueDate}
                        onChange={(e) => setManualReminderForm({ ...manualReminderForm, dueDate: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setManualReminderDialogOpen(false)}>
                      Cancel
                    </Button>
                    <Button
                      onClick={() => {
                        if (!manualReminderForm.title.trim()) {
                          toast.error("Please enter a title for the reminder");
                          return;
                        }
                        createManualReminder.mutate({
                          flockId,
                          houseId: flock.houseId,
                          reminderType: manualReminderForm.reminderType as "vaccination" | "feed_transition" | "house_preparation" | "environmental_check" | "routine_task" | "milestone" | "biosecurity" | "performance_alert",
                          title: manualReminderForm.title,
                          description: manualReminderForm.description || undefined,
                          dueDate: manualReminderForm.dueDate,
                          priority: manualReminderForm.priority,
                        });
                      }}
                      disabled={createManualReminder.isPending}
                    >
                      {createManualReminder.isPending ? "Creating..." : "Create Reminder"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </CardHeader>
          </Card>

          {/* Manage Templates Section */}
          <Collapsible open={templatesOpen} onOpenChange={setTemplatesOpen}>
            <Card>
              <CollapsibleTrigger asChild>
                <CardHeader className="cursor-pointer hover:bg-accent/50 transition-colors">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        Manage Reminder Templates
                        <Badge variant="secondary" className="text-xs">
                          {allTemplates?.length || 0} available
                        </Badge>
                      </CardTitle>
                      <CardDescription>Add or remove reminder templates for this flock</CardDescription>
                    </div>
                    <ChevronDown className={`h-5 w-5 transition-transform ${templatesOpen ? 'rotate-180' : ''}`} />
                  </div>
                </CardHeader>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <CardContent>
              {allTemplates && appliedTemplates ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {allTemplates.map((template: any) => {
                    const isApplied = appliedTemplates.includes(template.id);
                    return (
                      <div key={template.id} className="flex items-center space-x-2 p-3 border rounded-lg">
                        <input
                          type="checkbox"
                          checked={isApplied}
                          onChange={async (e) => {
                            try {
                              if (e.target.checked) {
                                await addTemplate.mutateAsync({ flockId, templateId: template.id });
                                toast.success(`Added template: ${template.name}`);
                              } else {
                                await removeTemplate.mutateAsync({ flockId, templateId: template.id });
                                toast.success(`Removed template: ${template.name}`);
                              }
                              utils.reminders.list.invalidate({ flockId });
                              utils.reminderTemplates.getAppliedTemplates.invalidate({ flockId });
                            } catch (error: any) {
                              toast.error(error.message);
                            }
                          }}
                          className="h-4 w-4"
                        />
                        <div className="flex-1">
                          <p className="font-medium">{template.name}</p>
                          <p className="text-sm text-muted-foreground">
                            Day {template.dayOffset} | {template.priority} priority
                          </p>
                        </div>
                        {isApplied && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={async () => {
                              try {
                                const result = await syncFromTemplate.mutateAsync({ flockId, templateId: template.id });
                                toast.success(`Synced ${result.newReminderCount} reminders from template`);
                                utils.reminders.list.invalidate({ flockId });
                              } catch (error: any) {
                                toast.error(error.message);
                              }
                            }}
                            disabled={syncFromTemplate.isPending}
                          >
                            <RefreshCw className={`h-4 w-4 mr-1 ${syncFromTemplate.isPending ? 'animate-spin' : ''}`} />
                            Sync
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
                ) : (
                  <p className="text-muted-foreground">Loading templates...</p>
                )}
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>

          {/* Active Reminders Section */}
          <Card>
            <CardHeader>
              <CardTitle>Active Reminders</CardTitle>
              <CardDescription>All reminders for this flock</CardDescription>
            </CardHeader>
            <CardContent>
              {flockReminders && flockReminders.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type</TableHead>
                      <TableHead>Title</TableHead>
                      <TableHead>Due Date</TableHead>
                      <TableHead>Priority</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {flockReminders.map((reminder: any) => (
                      <TableRow key={reminder.id}>
                        <TableCell>
                          <Badge variant="outline" className="capitalize">
                            {reminder.reminderType.replace('_', ' ')}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-medium">{reminder.title}</TableCell>
                        <TableCell>
                          {new Date(reminder.dueDate).toLocaleDateString()}
                        </TableCell>
                        <TableCell>
                          <Badge 
                            variant={reminder.priority === 'urgent' ? 'destructive' : 
                                   reminder.priority === 'high' ? 'default' : 
                                   reminder.priority === 'medium' ? 'secondary' : 'outline'}
                          >
                            {reminder.priority}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge 
                            variant={reminder.status === 'completed' ? 'default' : 
                                   reminder.status === 'dismissed' ? 'secondary' : 'outline'}
                          >
                            {reminder.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {reminder.status === 'pending' ? (
                            <div className="flex gap-2">
                              <Button 
                                size="sm" 
                                variant="outline"
                                onClick={() => setReminderActionDialog({ open: true, reminderId: reminder.id, action: "complete" })}
                                disabled={updateReminderStatus.isPending}
                              >
                                Complete
                              </Button>
                              <Button 
                                size="sm" 
                                variant="ghost"
                                onClick={() => setReminderActionDialog({ open: true, reminderId: reminder.id, action: "dismiss" })}
                                disabled={updateReminderStatus.isPending}
                              >
                                Dismiss
                              </Button>
                            </div>
                          ) : (
                            <div className="text-sm text-muted-foreground space-y-1">
                              {reminder.completedAt && (
                                <div className="text-xs">{format(new Date(reminder.completedAt), 'dd MMM yyyy')}</div>
                              )}
                              {reminder.actionNotes && (
                                <div className="italic">{reminder.actionNotes}</div>
                              )}
                              {!reminder.completedAt && !reminder.actionNotes && (
                                <span>—</span>
                              )}
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center text-muted-foreground py-8">
                  No reminders for this flock.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Harvest Records Tab */}
        <TabsContent value="harvests" className="space-y-4">
          {(() => {
            const totalHarvested = harvests?.reduce((sum, h) => sum + h.chickenCountLoaded, 0) || 0;
            const totalDeliveredWeight = harvests?.reduce((sum, h) => sum + (parseFloat(h.totalDeliveredWeightKg?.toString() || "0")), 0) || 0;
            const avgDeliveredWeight = totalHarvested > 0 ? totalDeliveredWeight / totalHarvested : 0;
            const avgShrinkage = harvests?.length
              ? harvests.reduce((sum, h) => sum + (parseFloat(h.shrinkagePercentage?.toString() || "0")), 0) / harvests.length
              : 0;

            return (
              <>
                {/* Summary Cards */}
                <div className="grid gap-4 md:grid-cols-4">
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium">Total Harvested</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold">{totalHarvested.toLocaleString()}</div>
                      <p className="text-xs text-muted-foreground">Birds caught</p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium">Recorded-loss-based Count</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold">{flock?.currentCount.toLocaleString()}</div>
                      <p className="text-xs text-muted-foreground">Not verified physical stock; harvest removals are not deducted</p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium">Avg Delivered Weight</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold">{formatWeight(avgDeliveredWeight, flock?.weightUnit)}</div>
                      <p className="text-xs text-muted-foreground">Per bird</p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium">Avg Shrinkage</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold">{avgShrinkage.toFixed(2)}%</div>
                      <p className="text-xs text-muted-foreground">Weight loss</p>
                    </CardContent>
                  </Card>
                </div>

                {/* Harvest Records Table */}
                <Card>
                  <CardHeader>
                    <CardTitle>Harvest Records</CardTitle>
                    <CardDescription>All catch records for this flock</CardDescription>
                  </CardHeader>
                  <CardContent>
                    {harvests && harvests.length > 0 ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Destination</TableHead>
                            <TableHead className="text-right">Birds Loaded</TableHead>
                            <TableHead className="text-right">Loaded Weight</TableHead>
                            <TableHead className="text-right">Delivered Weight</TableHead>
                            <TableHead className="text-right">Shrinkage</TableHead>
                            {allowed && (<TableHead className="text-right">Revenue</TableHead>)}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {harvests.map((harvest: any) => (
                            <TableRow key={harvest.id}>
                              <TableCell>{new Date(harvest.harvestDate).toLocaleDateString()}</TableCell>
                              <TableCell>{harvest.destination || "-"}</TableCell>
                              <TableCell className="text-right">{harvest.chickenCountLoaded.toLocaleString()}</TableCell>
                              <TableCell className="text-right">{formatWeight(parseFloat(harvest.totalLoadedWeightKg.toString()), flock?.weightUnit, 2)}</TableCell>
                              <TableCell className="text-right">
                                {harvest.totalDeliveredWeightKg ? formatWeight(parseFloat(harvest.totalDeliveredWeightKg.toString()), flock?.weightUnit, 2) : "-"}
                              </TableCell>
                              <TableCell className="text-right">
                                {harvest.shrinkagePercentage ? `${harvest.shrinkagePercentage}%` : "-"}
                              </TableCell>
                              {allowed && (<TableCell className="text-right">
                                {harvest.totalRevenue ? formatRand(parseFloat(harvest.totalRevenue)) : "-"}
                              </TableCell>)}
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <div className="text-center py-12 text-muted-foreground">
                        <p>No harvest records yet</p>
                        <p className="text-sm">Go to Harvests page to record bird catches</p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </>
            );
          })()}
        </TabsContent>

        {/* Activity Log Tab */}
        <TabsContent value="status-history" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Activity Log</CardTitle>
                <CardDescription>Complete audit trail of all activities for this flock</CardDescription>
              </div>
              <Select value={activityLogFilter} onValueChange={setActivityLogFilter}>
                <SelectTrigger className="w-[200px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Activities</SelectItem>
                  <SelectItem value="status">Status Changes</SelectItem>
                  <SelectItem value="health">Health Records</SelectItem>
                  <SelectItem value="vaccination">Vaccinations</SelectItem>
                  <SelectItem value="daily">Daily Records</SelectItem>
                  <SelectItem value="reminder">Reminders</SelectItem>
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent>
              {(() => {
                const filteredLogs = activityLogFilter === "all" 
                  ? activityLogs || []
                  : (activityLogs || []).filter(log => {
                      if (activityLogFilter === "status") return log.action.includes("status");
                      if (activityLogFilter === "health") return log.action.includes("health");
                      if (activityLogFilter === "vaccination") return log.action.includes("vaccination");
                      if (activityLogFilter === "daily") return log.action.includes("daily_record");
                      if (activityLogFilter === "reminder") return log.action.includes("reminder");
                      return true;
                    });

                return filteredLogs.length > 0 ? (
                  <div className="space-y-3">
                    {filteredLogs.map((log: any) => (
                      <div key={log.id} className="border rounded-lg p-4 space-y-2">
                        <div className="flex items-start justify-between">
                          <div className="space-y-1 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold capitalize">{log.action.replace(/_/g, ' ')}</span>
                            </div>
                            <div className="text-sm text-muted-foreground">
                              <AuditTimestamp value={log.createdAt} timezone={displaySettings?.timezone} timezoneError={timezoneError} />
                            </div>
                            {log.details && (
                              <div className="text-sm">
                                {log.details}
                              </div>
                            )}
                          </div>
                          {log.userName && (
                            <Badge variant="outline">{log.userName}</Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center text-muted-foreground py-8">
                    No {activityLogFilter === "all" ? "activities" : activityLogFilter + " activities"} recorded yet.
                  </div>
                );
              })()}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Catch Plan Tab */}
        <TabsContent value="catch-plan" className="space-y-4">
          {catchPlan ? (
            <>
              {/* Summary Cards */}
              <div className="grid gap-4 md:grid-cols-4">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Catch Days</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold">{catchPlan.totalCatchDays}</div>
                    <p className="text-xs text-muted-foreground">
                      {catchPlan.days.filter((d: any) => d.completedAt).length} completed
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Overall Target</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold">{catchPlan.overallTargetCatchingWeight.toFixed(3)} kg</div>
                    <p className="text-xs text-muted-foreground">Catching weight</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Target Delivered</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold">{catchPlan.overallTargetDeliveredWeight.toFixed(3)} kg</div>
                    <p className="text-xs text-muted-foreground">After {catchPlan.shrinkagePct}% shrinkage</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Daily Gain</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold">{(catchPlan.dailyGainKg * 1000).toFixed(0)} g</div>
                    <p className="text-xs text-muted-foreground">Per bird per day</p>
                  </CardContent>
                </Card>
              </div>

              {/* Per-Day Plan Table */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Daily Catch Schedule</CardTitle>
                    <CardDescription>
                      Per-day targets — weighted average equals contract target.
                      {catchPlan.processorMaxCatchingWeight && (
                        <span className="ml-1">Processor max: {catchPlan.processorMaxCatchingWeight.toFixed(3)} kg.</span>
                      )}
                    </CardDescription>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPlanCatchOpen(true)}
                    className="gap-1.5"
                  >
                    <Pencil className="h-4 w-4" />
                    Edit Plan
                  </Button>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Day</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Target Birds</TableHead>
                        <TableHead className="text-right">Target Catching Wt</TableHead>
                        <TableHead className="text-right">Target Delivered Wt</TableHead>
                        <TableHead className="text-right">Actual Catching Wt</TableHead>
                        <TableHead className="text-right">Variance</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {catchPlan.days.map((day: any) => {
                        const isCompleted = !!day.completedAt;
                        const exceedsMax = catchPlan.processorMaxCatchingWeight &&
                          day.targetCatchingWeight > catchPlan.processorMaxCatchingWeight;
                        const variance = isCompleted && day.actualAvgCatchingWeight != null
                          ? day.actualAvgCatchingWeight - day.targetCatchingWeight
                          : null;
                        return (
                          <TableRow key={day.day} className={isCompleted ? "opacity-70" : ""}>
                            <TableCell className="font-medium">Day {day.day}</TableCell>
                            <TableCell>
                              {isCompleted ? (
                                <Badge variant="default" className="bg-green-600">Completed</Badge>
                              ) : (
                                <Badge variant="outline">Pending</Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-right">{day.targetBirds.toLocaleString()}</TableCell>
                            <TableCell className={`text-right ${exceedsMax ? "text-destructive font-semibold" : ""}`}>
                              {day.targetCatchingWeight.toFixed(3)} kg
                              {exceedsMax && <span className="ml-1 text-xs">⚠</span>}
                            </TableCell>
                            <TableCell className="text-right">{day.targetDeliveredWeight.toFixed(3)} kg</TableCell>
                            <TableCell className="text-right">
                              {isCompleted && day.actualAvgCatchingWeight != null
                                ? `${day.actualAvgCatchingWeight.toFixed(3)} kg`
                                : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="text-right">
                              {variance !== null ? (
                                <span className={variance >= 0 ? "text-green-600" : "text-destructive"}>
                                  {variance >= 0 ? "+" : ""}{(variance * 1000).toFixed(0)} g
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              {/* Last Updated */}
              <p className="text-xs text-muted-foreground text-right">
                Plan last updated: {new Date(catchPlan.lastUpdatedAt).toLocaleString()}
              </p>
            </>
          ) : (
            <Card>
              <CardContent className="py-16 text-center">
                <Calendar className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-semibold mb-2">No Catch Plan Yet</h3>
                <p className="text-muted-foreground mb-6">
                  Create a multi-day catch plan to stagger catching weights and keep the
                  weighted house average on the contract target.
                </p>
                <Button onClick={() => setPlanCatchOpen(true)} className="gap-1.5">
                  <Plus className="h-4 w-4" />
                  Create Catch Plan
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* Reminder Action Dialog */}
      <Dialog open={reminderActionDialog.open} onOpenChange={(open) => !open && setReminderActionDialog({ open: false, reminderId: null, action: null })}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {reminderActionDialog.action === "complete" ? "Complete Reminder" : "Dismiss Reminder"}
            </DialogTitle>
            <DialogDescription>
              {reminderActionDialog.action === "complete"
                ? "Mark this reminder as completed. Add any notes about the action taken."
                : "Dismiss this reminder. Add a reason for dismissing if needed."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="action-notes">
                {reminderActionDialog.action === "complete" ? "Action Notes" : "Reason for Dismissal"}
              </Label>
              <Textarea
                id="action-notes"
                placeholder={reminderActionDialog.action === "complete" ? "Notes about the action taken..." : "Reason for dismissing..."}
                value={reminderActionNotes}
                onChange={(e) => setReminderActionNotes(e.target.value)}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReminderActionDialog({ open: false, reminderId: null, action: null })}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (reminderActionDialog.reminderId && reminderActionDialog.action) {
                  updateReminderStatus.mutate({
                    id: reminderActionDialog.reminderId,
                    status: reminderActionDialog.action === "complete" ? "completed" : "dismissed",
                    actionNotes: reminderActionNotes || undefined,
                  });
                }
              }}
              disabled={updateReminderStatus.isPending}
            >
              {updateReminderStatus.isPending ? "Updating..." : reminderActionDialog.action === "complete" ? "Complete" : "Dismiss"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Vaccination Update Dialog */}
      <Dialog open={vaccinationUpdateDialog.open} onOpenChange={(open) => setVaccinationUpdateDialog({ open, scheduleId: null })}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark Vaccination as Completed</DialogTitle>
            <DialogDescription>
              Record the actual administration date and details for this vaccination.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="actualDate">Actual Date Administered</Label>
              <Input
                id="actualDate"
                type="date"
                value={vaccinationUpdateForm.actualDate}
                onChange={(e) => setVaccinationUpdateForm({ ...vaccinationUpdateForm, actualDate: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="dosageUsed">Dosage Used (optional)</Label>
              <Input
                id="dosageUsed"
                placeholder="e.g., 1000 doses, 2ml per bird"
                value={vaccinationUpdateForm.dosageUsed}
                onChange={(e) => setVaccinationUpdateForm({ ...vaccinationUpdateForm, dosageUsed: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="vaccinationNotes">Notes (optional)</Label>
              <Textarea
                id="vaccinationNotes"
                placeholder="Any observations, issues, or additional details..."
                value={vaccinationUpdateForm.notes}
                onChange={(e) => setVaccinationUpdateForm({ ...vaccinationUpdateForm, notes: e.target.value })}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVaccinationUpdateDialog({ open: false, scheduleId: null })}>Cancel</Button>
            <Button
              onClick={() => {
                if (vaccinationUpdateDialog.scheduleId) {
                  updateVaccinationSchedule.mutate({
                    id: vaccinationUpdateDialog.scheduleId,
                    administeredDate: new Date(vaccinationUpdateForm.actualDate),
                    status: "completed",
                    notes: vaccinationUpdateForm.notes || undefined,
                  });
                }
              }}
              disabled={updateVaccinationSchedule.isPending}
            >
              {updateVaccinationSchedule.isPending ? "Saving..." : "Mark as Completed"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Stress Pack Administration Dialog */}
      <Dialog open={stressPackAdministrationDialog.open} onOpenChange={(open) => !open && closeStressPackAdministrationDialog()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Record Stress-Pack Administration</DialogTitle>
            <DialogDescription>
              Confirm the product, planned protocol, actual administration time, quantity, and operational notes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
              <div className="font-medium">{stressPackAdministrationDialog.schedule?.stressPack?.name || `Stress Pack #${stressPackAdministrationDialog.schedule?.stressPackId ?? ""}`}</div>
              <div className="text-muted-foreground">Planned: Day {stressPackAdministrationDialog.schedule?.startDay} to Day {stressPackAdministrationDialog.schedule?.endDay} · {stressPackAdministrationDialog.schedule?.dosageStrength || "single"} strength</div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="stressPackAdministeredAt">Administration Date and Time *</Label>
              <Input
                id="stressPackAdministeredAt"
                type="datetime-local"
                max={format(new Date(), "yyyy-MM-dd'T'HH:mm")}
                value={stressPackAdministrationForm.administeredAt}
                onChange={(event) => setStressPackAdministrationForm({ ...stressPackAdministrationForm, administeredAt: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="quantityUsed">Quantity Used</Label>
              <Input
                id="quantityUsed"
                placeholder="e.g., 5kg, 10 liters, 200g per 1000 birds"
                value={stressPackAdministrationForm.quantityUsed}
                onChange={(e) => setStressPackAdministrationForm({ ...stressPackAdministrationForm, quantityUsed: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="stressPackNotes">Notes (optional)</Label>
              <Textarea
                id="stressPackNotes"
                placeholder="Any observations, issues, or additional details..."
                value={stressPackAdministrationForm.notes}
                onChange={(e) => setStressPackAdministrationForm({ ...stressPackAdministrationForm, notes: e.target.value })}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeStressPackAdministrationDialog}>Cancel</Button>
            <Button
              onClick={() => {
                const schedule = stressPackAdministrationDialog.schedule;
                const administeredAt = new Date(stressPackAdministrationForm.administeredAt);
                if (!schedule) return;
                if (!stressPackAdministrationForm.quantityUsed.trim()) {
                  toast.error("Quantity used is required.");
                  return;
                }
                if (Number.isNaN(administeredAt.getTime()) || administeredAt.getTime() > Date.now()) {
                  toast.error("Administration date and time must not be in the future.");
                  return;
                }
                administerStressPackSchedule.mutate({
                  id: schedule.id,
                  administeredAt,
                  quantityUsed: stressPackAdministrationForm.quantityUsed.trim(),
                  notes: stressPackAdministrationForm.notes.trim() || undefined,
                });
              }}
              disabled={administerStressPackSchedule.isPending}
            >
              {administerStressPackSchedule.isPending ? "Recording..." : "Confirm Administration"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={preTransportDialogOpen} onOpenChange={setPreTransportDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Plan Pre-Transport Protocol</DialogTitle>
            <DialogDescription>Uses South African operational time and creates Day -3 stress support, feed-withdrawal, and collection reminders.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2 sm:grid-cols-2">
            <div className="space-y-1"><Label>Collection Date</Label><Input type="date" value={preTransportForm.collectionDate} onChange={(event) => setPreTransportForm({ ...preTransportForm, collectionDate: event.target.value })} /></div>
            <div className="space-y-1"><Label>Collection Time</Label><Input type="time" value={preTransportForm.collectionTime} onChange={(event) => setPreTransportForm({ ...preTransportForm, collectionTime: event.target.value })} /></div>
            <div className="space-y-1"><Label>Travel Duration (hours)</Label><Input type="number" min="0" step="0.5" value={preTransportForm.travelDurationHours} onChange={(event) => setPreTransportForm({ ...preTransportForm, travelDurationHours: event.target.value })} /></div>
            <div className="space-y-1"><Label>Feed Withdrawal (hours)</Label><Input type="number" min="1" max="24" value={preTransportForm.feedWithdrawalHours} onChange={(event) => setPreTransportForm({ ...preTransportForm, feedWithdrawalHours: event.target.value })} /></div>
            <div className="space-y-1"><Label>Stress Pack</Label><Select value={preTransportForm.stressPackId} onValueChange={(value) => setPreTransportForm({ ...preTransportForm, stressPackId: value })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">General support only</SelectItem>{availableStressPacks.map((pack: any) => <SelectItem key={pack.id} value={String(pack.id)}>{pack.name}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1"><Label>Dosage Strength</Label><Select value={preTransportForm.dosageStrength} onValueChange={(value: "single" | "double" | "triple") => setPreTransportForm({ ...preTransportForm, dosageStrength: value })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="single">Single</SelectItem><SelectItem value="double">Double</SelectItem><SelectItem value="triple">Triple</SelectItem></SelectContent></Select></div>
            <div className="space-y-1 sm:col-span-2"><Label>Notes</Label><Textarea value={preTransportForm.notes} onChange={(event) => setPreTransportForm({ ...preTransportForm, notes: event.target.value })} placeholder="Destination, processor instructions, or handling notes" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreTransportDialogOpen(false)}>Cancel</Button>
            <Button disabled={createPreTransportProtocol.isPending} onClick={() => createPreTransportProtocol.mutate({ flockId, collectionDate: preTransportForm.collectionDate, collectionTime: preTransportForm.collectionTime, travelDurationHours: preTransportForm.travelDurationHours, feedWithdrawalHours: Number(preTransportForm.feedWithdrawalHours), stressPackId: preTransportForm.stressPackId === "none" ? null : Number(preTransportForm.stressPackId), dosageStrength: preTransportForm.dosageStrength, notes: preTransportForm.notes || null })}>{createPreTransportProtocol.isPending ? "Saving…" : "Save Protocol"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Health Record Dialog */}
      <Dialog open={healthRecordDialogOpen} onOpenChange={setHealthRecordDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingHealthRecordId ? "Edit Health Record" : "Add Health Record"}</DialogTitle>
            <DialogDescription>
              {editingHealthRecordId ? "Update the health record details below." : "Record health observations, treatments, or veterinary visits for this flock."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="recordDate">Date</Label>
                <Input
                  id="recordDate"
                  type="date"
                  value={healthRecordForm.recordDate}
                  onChange={(e) => setHealthRecordForm({ ...healthRecordForm, recordDate: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="recordType">Record Type</Label>
                <Select
                  value={healthRecordForm.recordType}
                  onValueChange={(value) => setHealthRecordForm({ ...healthRecordForm, recordType: value as any })}
                >
                  <SelectTrigger id="recordType">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="observation">Observation</SelectItem>
                    <SelectItem value="treatment">Treatment</SelectItem>
                    <SelectItem value="veterinary_visit">Veterinary Visit</SelectItem>
                    <SelectItem value="medication">Medication</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                placeholder="Describe the health issue, observation, or reason for visit..."
                value={healthRecordForm.description}
                onChange={(e) => setHealthRecordForm({ ...healthRecordForm, description: e.target.value })}
                rows={3}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="treatment">Treatment (optional)</Label>
                <Input
                  id="treatment"
                  placeholder="Treatment provided"
                  value={healthRecordForm.treatment}
                  onChange={(e) => setHealthRecordForm({ ...healthRecordForm, treatment: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="medication">Medication (optional)</Label>
                <Input
                  id="medication"
                  placeholder="Medication name"
                  value={healthRecordForm.medication}
                  onChange={(e) => setHealthRecordForm({ ...healthRecordForm, medication: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="dosage">Dosage (optional)</Label>
                <Input
                  id="dosage"
                  placeholder="e.g., 10ml per bird"
                  value={healthRecordForm.dosage}
                  onChange={(e) => setHealthRecordForm({ ...healthRecordForm, dosage: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="veterinarianName">Veterinarian Name (optional)</Label>
                <Input
                  id="veterinarianName"
                  placeholder="Veterinarian name"
                  value={healthRecordForm.veterinarianName}
                  onChange={(e) => setHealthRecordForm({ ...healthRecordForm, veterinarianName: e.target.value })}
                />
              </div>
            </div>
            {allowed && (<div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="cost">Cost (R)</Label>
                <Input
                  id="cost"
                  type="number"
                  step="0.01"
                  value={healthRecordForm.cost}
                  onChange={(e) => setHealthRecordForm({ ...healthRecordForm, cost: parseFloat(e.target.value) || 0 })}
                />
              </div>
            </div>)}
            <div>
              <Label htmlFor="notes">Additional Notes (optional)</Label>
              <Textarea
                id="notes"
                placeholder="Any additional observations or notes..."
                value={healthRecordForm.notes}
                onChange={(e) => setHealthRecordForm({ ...healthRecordForm, notes: e.target.value })}
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setHealthRecordDialogOpen(false);
              setEditingHealthRecordId(null);
              resetHealthRecordForm();
            }}>Cancel</Button>
            <Button
              onClick={() => {
                if (editingHealthRecordId) {
                  updateHealthRecord.mutate({
                    id: editingHealthRecordId,
                    recordDate: new Date(healthRecordForm.recordDate),
                    recordType: healthRecordForm.recordType,
                    description: healthRecordForm.description,
                    treatment: healthRecordForm.treatment || undefined,
                    medication: healthRecordForm.medication || undefined,
                    dosage: healthRecordForm.dosage || undefined,
                    veterinarianName: healthRecordForm.veterinarianName || undefined,
                    ...(allowed ? { cost: healthRecordForm.cost ? Number(healthRecordForm.cost) : undefined } : {}),
                    notes: normalizeHealthRecordNotes(healthRecordForm.notes),
                  });
                } else {
                  createHealthRecord.mutate({
                    flockId,
                    recordDate: new Date(healthRecordForm.recordDate),
                    recordType: healthRecordForm.recordType,
                    description: healthRecordForm.description,
                    treatment: healthRecordForm.treatment || undefined,
                    medication: healthRecordForm.medication || undefined,
                    dosage: healthRecordForm.dosage || undefined,
                    veterinarianName: healthRecordForm.veterinarianName || undefined,
                    ...(allowed ? { cost: healthRecordForm.cost ? Number(healthRecordForm.cost) : undefined } : {}),
                    notes: normalizeHealthRecordNotes(healthRecordForm.notes),
                  });
                }
              }}
              disabled={(editingHealthRecordId ? updateHealthRecord.isPending : createHealthRecord.isPending) || !healthRecordForm.description}
            >
              {(editingHealthRecordId ? updateHealthRecord.isPending : createHealthRecord.isPending) ? "Saving..." : (editingHealthRecordId ? "Save Changes" : "Add Record")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}


// Status Change Dialog Component
function StatusChangeDialog({ flockId, currentStatus }: { flockId: number; currentStatus: string }) {
  const [open, setOpen] = useState(false);
  const [newStatus, setNewStatus] = useState(currentStatus);
  const [reason, setReason] = useState("");
  const utils = trpc.useUtils();

  const changeStatus = trpc.flocks.changeStatus.useMutation({
    onSuccess: () => {
      utils.flocks.getById.invalidate({ id: flockId });
      utils.flocks.list.invalidate();
      toast.success("Flock status updated successfully");
      setOpen(false);
      setReason("");
    },
    onError: (error) => {
      toast.error(`Failed to update status: ${error.message}`);
    },
  });

  const handleSubmit = () => {
    if (!reason.trim()) {
      toast.error("Please provide a reason for the status change");
      return;
    }
    changeStatus.mutate({
      flockId,
      status: newStatus as "planned" | "active" | "completed" | "cancelled",
      reason,
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">Change Status</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change Flock Status</DialogTitle>
          <DialogDescription>
            Manually override the flock status. This action will be logged in the audit trail.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label htmlFor="status">New Status</Label>
            <Select value={newStatus} onValueChange={setNewStatus}>
              <SelectTrigger id="status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="planned">Planned</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="reason">Reason for Change</Label>
            <Textarea
              id="reason"
              placeholder="e.g., Delayed placement due to weather, Early activation for house prep, etc."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={changeStatus.isPending}>
            {changeStatus.isPending ? "Updating..." : "Update Status"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
