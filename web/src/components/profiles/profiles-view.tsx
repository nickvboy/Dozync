"use client";

import * as React from "react";
import { Check, Plus, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { GENDERS, type Gender } from "@/lib/domain/constants";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/trpc/react";

export function ProfilesView() {
  const utils = api.useUtils();
  const profilesQuery = api.profile.list.useQuery();
  const syncStatusQuery = api.sync.status.useQuery();

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [fullName, setFullName] = React.useState("");
  const [age, setAge] = React.useState("");
  const [gender, setGender] = React.useState<Gender>("DO_NOT_SPECIFY");
  const [allergies, setAllergies] = React.useState("");
  const [medicalConditions, setMedicalConditions] = React.useState("");
  const [deleteTargetId, setDeleteTargetId] = React.useState<string | null>(null);

  const createMutation = api.profile.create.useMutation({
    onSuccess: async () => {
      await utils.profile.list.invalidate();
      toast.success("Family profile created");
      setDialogOpen(false);
      setFullName("");
      setAge("");
      setAllergies("");
      setMedicalConditions("");
    },
    onError: (err) => toast.error(err.message),
  });

  const setCurrentMutation = api.profile.setCurrent.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.profile.list.invalidate(),
        utils.medication.invalidate(),
        utils.schedule.invalidate(),
        utils.analytics.invalidate(),
      ]);
      toast.success("Active profile updated");
    },
  });

  const deleteMutation = api.profile.delete.useMutation({
    onSuccess: async () => {
      await utils.profile.list.invalidate();
      toast.success("Profile removed");
      setDeleteTargetId(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const profiles = profilesQuery.data ?? [];
  const clinicalNotesAllowed = syncStatusQuery.data?.consent.syncClinicalProfileNotes ?? false;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Family Profiles</h1>
          <p className="text-sm text-muted-foreground">
            Manage separate medication rosters, schedules, and preferences for each family member.
          </p>
        </div>
        <Button onClick={() => setDialogOpen(true)}>
          <Plus className="h-4 w-4" />
          {profiles.length === 0 ? "Create patient profile" : "New Profile"}
        </Button>
      </div>

      {profilesQuery.isSuccess && profiles.length === 0 && (
        <Card>
          <CardContent className="pt-5 text-sm text-muted-foreground">
            Create a patient profile to manage medicines and dose history. If you create a profile
            on Android, it will appear here after you confirm sync there.
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {profiles.map((p) => (
          <Card key={p.profileId}>
            <CardContent className="space-y-4 pt-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-container text-primary">
                    <UserRound className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-bold text-foreground">{p.fullName}</h2>
                      {p.isCurrentUser ? <Badge variant="solid">Active</Badge> : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Age {p.age} · Late {p.considerLateAfter}m · Missed {p.considerMissedAfter}m
                    </p>
                  </div>
                </div>
              </div>

              {(p.allergies || p.medicalConditions) && (
                <div className="space-y-1 rounded-xl bg-muted/50 p-3 text-xs">
                  {p.allergies ? (
                    <p>
                      <span className="font-semibold text-destructive">Allergies:</span>{" "}
                      {p.allergies}
                    </p>
                  ) : null}
                  {p.medicalConditions ? (
                    <p>
                      <span className="font-semibold text-foreground">Conditions:</span>{" "}
                      {p.medicalConditions}
                    </p>
                  ) : null}
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                {!p.isCurrentUser ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={setCurrentMutation.isPending}
                    onClick={() => setCurrentMutation.mutate({ profileId: p.profileId })}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Switch to Profile
                  </Button>
                ) : (
                  <span className="text-xs font-medium text-primary">Currently selected</span>
                )}

                {profiles.length > 1 ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setDeleteTargetId(p.profileId)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Create Profile Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Family Profile</DialogTitle>
            <DialogDescription>
              Each profile keeps isolated medications, schedules, stock counts, and adherence logs.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="prof-name">Full Name</Label>
              <Input
                id="prof-name"
                placeholder="Patient name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="prof-age">Age</Label>
                <Input
                  id="prof-age"
                  type="number"
                  min={0}
                  max={130}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Gender</Label>
                <Select value={gender} onValueChange={(v) => setGender(v as Gender)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GENDERS.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g === "DO_NOT_SPECIFY" ? "Do not specify" : g}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {clinicalNotesAllowed ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-allergies">Allergies (optional)</Label>
                  <Input
                    id="prof-allergies"
                    value={allergies}
                    onChange={(e) => setAllergies(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-conditions">Medical Conditions (optional)</Label>
                  <Textarea
                    id="prof-conditions"
                    value={medicalConditions}
                    onChange={(e) => setMedicalConditions(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <p className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">
                Allergies & clinical condition sync is OFF by default. Enable it in{" "}
                <strong>Sync & Privacy</strong> if you wish to store clinical profile notes in the
                cloud.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={createMutation.isPending || !age.trim() || !Number.isInteger(Number(age)) ||
                Number(age) < 0 || Number(age) > 130}
              onClick={() => {
                if (!fullName.trim()) {
                  toast.error("Enter a profile name");
                  return;
                }
                createMutation.mutate({
                  fullName: fullName.trim(),
                  age: Number(age),
                  gender,
                  isCurrentUser: profiles.length === 0,
                  allergies: allergies.trim() || null,
                  medicalConditions: medicalConditions.trim() || null,
                });
              }}
            >
              Create Profile
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Safeguard */}
      <AlertDialog
        open={Boolean(deleteTargetId)}
        onOpenChange={(o) => !o && setDeleteTargetId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete family profile?</AlertDialogTitle>
            <AlertDialogDescription>
              This will tombstone the profile and its medications for synced devices. This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleteTargetId) deleteMutation.mutate({ profileId: deleteTargetId });
              }}
            >
              Delete Profile
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
