"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { BellOff, Camera, Download, MapPin, MessageSquareOff, Smartphone } from "lucide-react";
import { toast } from "sonner";
import {
  LATE_AFTER_OPTIONS,
  MISSED_AFTER_OPTIONS,
  TIME_FORMATS,
  type TimeFormat,
} from "@/lib/domain/constants";
import { useAccessibility } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/trpc/react";

export function SettingsView() {
  const { theme, setTheme } = useTheme();
  const { strongBorders, setStrongBorders } = useAccessibility();
  const utils = api.useUtils();

  const profilesQuery = api.profile.list.useQuery();
  const activeProfile =
    profilesQuery.data?.find((p) => p.isCurrentUser) ?? profilesQuery.data?.[0] ?? null;

  const exportQuery = api.analytics.exportData.useQuery(
    { profileId: activeProfile?.profileId },
    { enabled: false },
  );

  const updateProfileMutation = api.profile.update.useMutation({
    onSuccess: async () => {
      await utils.profile.list.invalidate();
      toast.success("Preference saved");
    },
    onError: (err) => toast.error(err.message),
  });

  if (profilesQuery.isLoading || !activeProfile) {
    return <Skeleton className="h-72 rounded-2xl" />;
  }

  const patchProfile = (patch: Record<string, unknown>) => {
    updateProfileMutation.mutate({
      profileId: activeProfile.profileId,
      ...patch,
    });
  };

  const handleDownloadJson = async () => {
    const res = await exportQuery.refetch();
    if (!res.data) return;
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dozync-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported Dozync JSON backup");
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings & Preferences</h1>
        <p className="text-sm text-muted-foreground">
          Configure appearance, dose tracking rules, and exports for {activeProfile.fullName}.
        </p>
      </div>

      {/* Appearance & Accessibility */}
      <Card>
        <CardHeader>
          <CardTitle>Appearance & Accessibility</CardTitle>
          <CardDescription>
            Inherits Android Dozync&apos;s purple light/dark themes and Strong Borders mode.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Theme</Label>
              <Select
                value={theme ?? "system"}
                onValueChange={(v) => {
                  setTheme(v);
                  patchProfile({ theme: v.toUpperCase() });
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">System Default</SelectItem>
                  <SelectItem value="light">Light (#6339B5 Purple)</SelectItem>
                  <SelectItem value="dark">Dark (#C6ABFF Purple)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Time Format</Label>
              <Select
                value={activeProfile.timeFormat}
                onValueChange={(v) => patchProfile({ timeFormat: v as TimeFormat })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIME_FORMATS.map((tf) => (
                    <SelectItem key={tf} value={tf}>
                      {tf === "HOUR_12" ? "12-hour (AM/PM)" : tf === "HOUR_24" ? "24-hour" : "System"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <SettingSwitch
            title="Strong Borders (High-Contrast Outlines)"
            description="Applies uniform high-contrast borders across cards, badges, and fields."
            checked={strongBorders || activeProfile.thickerCalendarDayHighlight}
            onChange={(v) => {
              setStrongBorders(v);
              patchProfile({ thickerCalendarDayHighlight: v });
            }}
          />

          <SettingSwitch
            title="Timeline Mode on Today Screen"
            description="Display today's medication schedule as a vertical timeline."
            checked={activeProfile.timelineModeEnabled}
            onChange={(v) => patchProfile({ timelineModeEnabled: v })}
          />

          <SettingSwitch
            title="Collapsible Time Slots"
            description="Allow collapsing and expanding medication time-slot groups."
            checked={activeProfile.slotRollupEnabled}
            onChange={(v) => patchProfile({ slotRollupEnabled: v })}
          />
        </CardContent>
      </Card>

      {/* Dose Tracking Preferences */}
      <Card>
        <CardHeader>
          <CardTitle>Dose Tracking Rules</CardTitle>
          <CardDescription>Synced with your Android profile preferences.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Consider Dose Late After</Label>
              <Select
                value={String(activeProfile.considerLateAfter)}
                onValueChange={(v) => patchProfile({ considerLateAfter: Number(v) })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LATE_AFTER_OPTIONS.map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {m} minutes ({m / 60 >= 1 ? `${m / 60}h` : `${m}m`})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Consider Dose Missed After</Label>
              <Select
                value={String(activeProfile.considerMissedAfter)}
                onValueChange={(v) => patchProfile({ considerMissedAfter: Number(v) })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MISSED_AFTER_OPTIONS.map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {m} minutes ({m / 60 >= 1 ? `${m / 60}h` : `${m}m`})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <SettingSwitch
            title="Allow Clinical Dose Skipping"
            description="Show Skip button with required clinical reason (does not penalize adherence)."
            checked={activeProfile.allowDoseSkipping}
            onChange={(v) => patchProfile({ allowDoseSkipping: v })}
          />
          <SettingSwitch
            title="Allow Custom Dose Intake Time"
            description="Allow backdating or adjusting the actual intake time when logging a dose."
            checked={activeProfile.allowCustomDoseTime}
            onChange={(v) => patchProfile({ allowCustomDoseTime: v })}
          />
          <SettingSwitch
            title="Allow Dose Undo (With Confirmation)"
            description="Permit reverting a logged dose back to Pending and restoring deducted stock."
            checked={activeProfile.allowDoseUndo}
            onChange={(v) => patchProfile({ allowDoseUndo: v })}
          />
          <SettingSwitch
            title="Allow Per-Dose Symptom & Meal Notes"
            description="Attach meal context or symptom notes to individual doses."
            checked={activeProfile.allowDoseNotes}
            onChange={(v) => patchProfile({ allowDoseNotes: v })}
          />
        </CardContent>
      </Card>

      {/* Data Export */}
      <Card>
        <CardHeader>
          <CardTitle>Data Export</CardTitle>
          <CardDescription>
            Download a portable JSON snapshot of your profiles, medications, and synced dose history.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={handleDownloadJson}>
            <Download className="h-4 w-4" />
            Export Profile Data (JSON)
          </Button>
        </CardContent>
      </Card>

      {/* Honest Android-Only Capabilities Panel */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Smartphone className="h-5 w-5 text-primary" />
              Android Device-Only Capabilities
            </CardTitle>
            <Badge variant="outline">Not faked in browser</Badge>
          </div>
          <CardDescription>
            These safety-critical capabilities rely on native Android OS APIs and are configured
            exclusively on your Android device.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <DeviceOnlyItem
            icon={<BellOff className="h-4 w-4" />}
            title="Full-Screen Alarms, Nagging & Snoozes"
            detail={`Profile setting: ${activeProfile.reminderType} · Snooze ${activeProfile.snoozeDuration}m. Runs locally via Android AlarmManager; synced history never replays alarms.`}
          />
          <DeviceOnlyItem
            icon={<Camera className="h-4 w-4" />}
            title="Photo Confirmation Gate"
            detail="Original photos stay on Android. You can opt in on Android to sync small thumbnails to your signed-in web dashboard."
          />
          <DeviceOnlyItem
            icon={<MapPin className="h-4 w-4" />}
            title="Location Verification & Geofence Snooze"
            detail="Saved places and precise GPS checks run strictly on-device; web doses are tagged Web Self-Reported."
          />
          <DeviceOnlyItem
            icon={<MessageSquareOff className="h-4 w-4" />}
            title="Opt-In Carrier SMS Caregiver Alerts"
            detail="Sent directly via the Android device's carrier SIM. Synced web updates never trigger carrier SMS replay."
          />
        </CardContent>
      </Card>
    </div>
  );
}

function SettingSwitch({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-3.5">
      <div className="space-y-0.5">
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function DeviceOnlyItem({
  icon,
  title,
  detail,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-muted/40 p-3.5">
      <div className="flex items-center gap-2 font-semibold text-sm text-foreground">
        <span className="text-primary">{icon}</span>
        {title}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}
