"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/trpc/react";

// Signed-in owner only. Public analytics never receives photo availability or image bytes.
export function DosePhotoThumbnail({ entryId, name }: { entryId: string; name: string }) {
  const [open, setOpen] = React.useState(false);
  const [hidden, setHidden] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const utils = api.useUtils();
  const url = "/api/doses/" + encodeURIComponent(entryId) + "/photo";
  if (hidden) return null;

  async function remove() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method: "DELETE", headers: { "X-Dozync-Action": "delete-photo" } });
      if (!response.ok) throw new Error("Could not remove this photo.");
      setOpen(false);
      setHidden(true);
      await Promise.all([utils.schedule.getRange.invalidate(), utils.analytics.dayDetails.invalidate()]);
    } catch { setError("Could not remove this photo. Try again."); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" aria-label={"View confirmation photo for " + name}
      className="shrink-0 rounded-lg border border-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      onClick={() => setOpen(true)}>
      {/* The authenticated endpoint is deliberately not passed through an image optimizer. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" width={48} height={48} loading="lazy"
        className="h-12 w-12 rounded-lg object-cover" onError={() => setHidden(true)} />
    </button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirmation photo</DialogTitle>
          <DialogDescription>{name} · Visible only when signed in to this account.</DialogDescription>
        </DialogHeader>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={"Confirmation photo for " + name} className="max-h-[55vh] w-full rounded-lg object-contain" />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="destructive" disabled={busy} onClick={remove}>
            {busy ? "Removing…" : "Remove web photo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
