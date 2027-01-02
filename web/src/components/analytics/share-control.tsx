"use client";

import * as React from "react";
import { Copy, Link2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/trpc/react";

export function AnalyticsShareControl({ profileId }: { profileId: string }) {
  const [open, setOpen] = React.useState(false);
  const [confirmRevoke, setConfirmRevoke] = React.useState(false);
  const [origin, setOrigin] = React.useState("");
  const utils = api.useUtils();
  const key = { profileId };
  const status = api.analytics.shareStatus.useQuery(key, { enabled: open, staleTime: 0 });
  const create = api.analytics.createShare.useMutation({
    onSuccess: (data) => {
      utils.analytics.shareStatus.setData(key, data);
      toast.success("Share link created");
    },
    onError: (err) => toast.error(err.message),
  });
  const revoke = api.analytics.revokeShare.useMutation({
    onSuccess: () => {
      utils.analytics.shareStatus.setData(key, null);
      setConfirmRevoke(false);
      toast.success("Share link revoked");
    },
    onError: (err) => toast.error(err.message),
  });
  React.useEffect(() => {
    setOrigin(window.location.origin);
  }, []);
  const link = status.data && origin ? origin + status.data.path : "";
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Link copied");
    } catch {
      toast.error("Copy the link from the field below.");
    }
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setConfirmRevoke(false);
          setOpen(true);
        }}
      >
        <Link2 className="h-4 w-4" /> Share analytics
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share profile analytics</DialogTitle>
            <DialogDescription>
              Anyone with this link can view this profile’s name, medication names, dose amounts, scheduled and recorded times, and adherence
              statistics without signing in. The report is read-only and updates automatically. You
              can revoke the link at any time.
            </DialogDescription>
          </DialogHeader>
          {status.isLoading ? (
            <p className="text-sm text-muted-foreground">Checking link status…</p>
          ) : status.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Could not check the link. Try reopening this dialog.
            </p>
          ) : link ? (
            <div className="space-y-2">
              <label htmlFor="share-analytics-link" className="text-sm font-medium">
                Profile link
              </label>
              <div className="flex gap-2">
                <Input
                  id="share-analytics-link"
                  value={link}
                  readOnly
                  onFocus={(e) => e.target.select()}
                />
                <Button onClick={copyLink}>
                  <Copy className="h-4 w-4" /> Copy
                </Button>
              </div>
            </div>
          ) : (
            <Button
              disabled={create.isPending}
              onClick={() =>
                create.mutate({
                  profileId,
                  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
                })
              }
            >
              <Link2 className="h-4 w-4" /> Create share link
            </Button>
          )}
          {link && (
            <DialogFooter>
              {confirmRevoke ? (
                <>
                  <span className="self-center text-sm">Disable this link?</span>
                  <Button variant="outline" onClick={() => setConfirmRevoke(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(key)}
                  >
                    Revoke
                  </Button>
                </>
              ) : (
                <Button variant="outline" onClick={() => setConfirmRevoke(true)}>
                  <Unlink className="h-4 w-4" /> Revoke link
                </Button>
              )}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
