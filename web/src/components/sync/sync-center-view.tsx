"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/trpc/react";

export function SyncCenterView() {
  const utils = api.useUtils();
  const statusQuery = api.sync.status.useQuery();

  const [tokenDialogOpen, setTokenDialogOpen] = React.useState(false);
  const [deviceName, setDeviceName] = React.useState("Pixel Android (Opt-In)");
  const [issuedToken, setIssuedToken] = React.useState<{
    deviceId: string;
    rawToken: string;
  } | null>(null);

  const consentMutation = api.sync.updateConsent.useMutation({
    onSuccess: async () => {
      await utils.sync.status.invalidate();
      toast.success("Privacy consent scopes updated");
    },
    onError: (err) => toast.error(err.message),
  });

  const issueTokenMutation = api.sync.issueDeviceToken.useMutation({
    onSuccess: async (res) => {
      setIssuedToken({ deviceId: res.deviceId, rawToken: res.rawToken });
      await utils.sync.status.invalidate();
      toast.success("Android sync token generated");
    },
    onError: (err) => toast.error(err.message),
  });

  const revokeMutation = api.sync.revokeDevice.useMutation({
    onSuccess: async () => {
      await utils.sync.status.invalidate();
      toast.success("Device access revoked");
    },
    onError: (err) => toast.error(err.message),
  });

  const acknowledgeMutation = api.sync.acknowledgeConflict.useMutation({
    onSuccess: async () => {
      await utils.sync.status.invalidate();
      toast.success("Conflict marked reviewed");
    },
  });

  if (statusQuery.isLoading || !statusQuery.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-48 rounded-2xl" />
      </div>
    );
  }

  const { account, consent, devices, conflicts, activeDeviceCount, unresolvedConflictCount } =
    statusQuery.data;

  const updateConsentKey = (key: keyof typeof consent, value: boolean) => {
    consentMutation.mutate({
      ...consent,
      [key]: value,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Opt-In Sync & Privacy</h1>
          <p className="text-sm text-muted-foreground">
            Manage linked Android devices, granular privacy scopes, and sync conflict audits.
          </p>
        </div>
        <Button
          onClick={() => {
            setIssuedToken(null);
            setTokenDialogOpen(true);
          }}
        >
          <KeyRound className="h-4 w-4" />
          Link Android Device
        </Button>
      </div>

      {/* Sync Overview */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Account Sync Cursor</p>
              <p className="mt-1 text-2xl font-bold">rev #{account.syncRevision}</p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-container text-primary">
              <Cloud className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Linked Active Devices</p>
              <p className="mt-1 text-2xl font-bold">{activeDeviceCount}</p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-success-container text-success-container-foreground">
              <Smartphone className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Conflicts to Review</p>
              <p className="mt-1 text-2xl font-bold">{unresolvedConflictCount}</p>
            </div>
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                unresolvedConflictCount > 0
                  ? "bg-warning-container text-warning-container-foreground"
                  : "bg-success-container text-success-container-foreground"
              }`}
            >
              {unresolvedConflictCount > 0 ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <ShieldCheck className="h-5 w-5" />
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Privacy & Consent Scopes */}
      <Card>
        <CardHeader>
          <CardTitle>Local-by-Default Privacy Scopes</CardTitle>
          <CardDescription>
            Confirmation photos, GPS coordinates/saved places, and carrier SMS contacts remain
            strictly local on Android. Control which optional metadata fields may sync.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ConsentRow
            title="Medications, Schedules & Dose History"
            description="Core opt-in sync payload (medication definitions, schedule slots, taken/skipped status, and dose notes)."
            checked={consent.syncMedicationAndSchedule}
            onChange={(v) => updateConsentKey("syncMedicationAndSchedule", v)}
          />
          <ConsentRow
            title="Clinical Profile Notes (Allergies & Medical Conditions)"
            description="OFF by default. When disabled, allergies and medical conditions are stripped from sync payloads."
            checked={consent.syncClinicalProfileNotes}
            onChange={(v) => updateConsentKey("syncClinicalProfileNotes", v)}
          />
          <ConsentRow
            title="Local Verification Status Badges (Metadata Only)"
            description="OFF by default. Shares only verification status. Separate photo-thumbnail consent is managed on Android; GPS coordinates and original photos stay local."
            checked={consent.syncVerificationBadges}
            onChange={(v) => updateConsentKey("syncVerificationBadges", v)}
          />
          <ConsentRow
            title="Profile Contact Phone Number"
            description="OFF by default. Keeps phone numbers strictly local on Android unless explicitly enabled."
            checked={consent.syncContactDetails}
            onChange={(v) => updateConsentKey("syncContactDetails", v)}
          />
        </CardContent>
      </Card>

      {/* Linked Devices */}
      <Card>
        <CardHeader>
          <CardTitle>Linked Sync Devices</CardTitle>
          <CardDescription>
            Each Android device receives a dedicated hashed bearer token (`POST /api/v1/sync`).
            Revoking a token immediately blocks further sync without wiping local phone data.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {devices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No devices linked yet. Click <strong>Link Android Device</strong> or sign in from
              Dozync Android → Menu → Cloud Setup.
            </p>
          ) : (
            devices.map((dev) => (
              <div
                key={dev.id}
                className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-bold text-foreground">{dev.deviceName}</p>
                    <Badge variant={dev.revokedAt ? "destructive" : "success"}>
                      {dev.revokedAt ? "Revoked" : dev.syncState}
                    </Badge>
                    <Badge variant="outline">{dev.platform}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Device ID: <code>{dev.deviceId}</code> · Cursor: rev #{dev.lastCursor} · Last
                    sync: {dev.lastSyncedAt ? new Date(dev.lastSyncedAt).toLocaleString() : "Never"}
                  </p>
                </div>

                {!dev.revokedAt ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate({ deviceRecordId: dev.id })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Revoke
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Conflict Audit Log */}
      <Card>
        <CardHeader>
          <CardTitle>Conflict Resolution Audit Log</CardTitle>
          <CardDescription>
            When offline Android edits and Web edits collide, deterministic clinical precedence and
            Last-Write-Wins rules resolve them automatically and log the outcome here.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {conflicts.length === 0 ? (
            <div className="flex items-center gap-2.5 rounded-xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-success" />
              No sync conflicts recorded.
            </div>
          ) : (
            conflicts.map((conflict) => (
              <div
                key={conflict.id}
                className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-warning" />
                    <span className="text-sm font-bold">
                      {conflict.entityType} · {conflict.resolution}
                    </span>
                    <Badge variant={conflict.resolvedAt ? "secondary" : "warning"}>
                      {conflict.resolvedAt ? "Reviewed" : "Needs Review"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{conflict.reason}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Entity: <code>{conflict.entityId}</code> · Winner: {conflict.winningOrigin} vs{" "}
                    {conflict.losingOrigin}
                  </p>
                </div>

                {!conflict.resolvedAt ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={acknowledgeMutation.isPending}
                    onClick={() => acknowledgeMutation.mutate({ conflictId: conflict.id })}
                  >
                    Mark Reviewed
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Link Device Token Modal */}
      <Dialog open={tokenDialogOpen} onOpenChange={setTokenDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link Android Device</DialogTitle>
            <DialogDescription>
              Generate a one-time device bearer token for Dozync Android&apos;s Cloud Setup screen.
              Only the SHA-256 hash is stored on the server.
            </DialogDescription>
          </DialogHeader>

          {!issuedToken ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="dev-name">Device Name</Label>
                <Input
                  id="dev-name"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setTokenDialogOpen(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={issueTokenMutation.isPending}
                  onClick={() =>
                    issueTokenMutation.mutate({
                      deviceName: deviceName.trim() || "Android Device",
                      platform: "ANDROID",
                    })
                  }
                >
                  Generate Token
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-warning/40 bg-warning-container/40 p-3 text-xs text-warning-container-foreground">
                Copy this token now — it will not be shown again.
              </div>
              <div className="space-y-1.5">
                <Label>Device ID</Label>
                <Input readOnly value={issuedToken.deviceId} />
              </div>
              <div className="space-y-1.5">
                <Label>Bearer Token</Label>
                <div className="flex gap-2">
                  <Input readOnly value={issuedToken.rawToken} className="font-mono text-xs" />
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={async () => {
                      await navigator.clipboard.writeText(issuedToken.rawToken);
                      toast.success("Token copied");
                    }}
                    aria-label="Copy token"
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <DialogFooter>
                <Button onClick={() => setTokenDialogOpen(false)}>Done</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ConsentRow({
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
    <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-4">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
