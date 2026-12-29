"use client";

import * as React from "react";
import { Copy, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { formatDosageDisplay, formatStockQuantity } from "@/lib/domain/recurrence";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PillVisual } from "@/components/ui/pill-visual";
import { Switch } from "@/components/ui/switch";
import { api } from "@/trpc/react";

const PRESET_DAYS = [15, 30, 60, 90] as const;

export function PharmacyOrderView() {
  const [supplyDays, setSupplyDays] = React.useState(30);
  const [lowStockOnly, setLowStockOnly] = React.useState(false);
  const [allProfiles, setAllProfiles] = React.useState(false);

  const profilesQuery = api.profile.list.useQuery();
  const activeProfile =
    profilesQuery.data?.find((p) => p.isCurrentUser) ?? profilesQuery.data?.[0] ?? null;

  const orderQuery = api.analytics.pharmacyOrder.useQuery(
    {
      profileId: allProfiles ? undefined : activeProfile?.profileId,
      supplyDays: Math.max(1, Math.min(365, supplyDays || 30)),
      lowStockOnly,
    },
    { enabled: Boolean(activeProfile?.profileId) || allProfiles },
  );

  const items = orderQuery.data?.items ?? [];

  const copyOrderList = async () => {
    const lines = [
      `Dozync Pharmacy Refill Order (${supplyDays}-day supply)`,
      "----------------------------------------",
      ...items.map(
        (i) =>
          `- ${i.medicationName} (${formatDosageDisplay(i.dosage, i.dosageUnit)}) [${i.profileName}]: Order ${i.recommendedOrderQuantity} units (estimated ${supplyDays}d need: ${i.requiredQuantity}, on hand: ${i.currentStock !== null ? formatStockQuantity(i.currentStock) : "untracked"})`,
      ),
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    toast.success("Copied pharmacist refill order to clipboard");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Pharmacy Refill Order</h1>
          <p className="text-sm text-muted-foreground">
            Calculates exact supply quantities using the same recurrence & bottle rules as Android.
          </p>
        </div>
        <Button onClick={copyOrderList} disabled={items.length === 0}>
          <Copy className="h-4 w-4" />
          Copy Order List
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Order Parameters</CardTitle>
          <CardDescription>Choose supply horizon and consolidation scope.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label>Preset Supply Days</Label>
              <div className="flex gap-2">
                {PRESET_DAYS.map((d) => (
                  <Button
                    key={d}
                    type="button"
                    size="sm"
                    variant={supplyDays === d ? "default" : "outline"}
                    onClick={() => setSupplyDays(d)}
                  >
                    {d} days
                  </Button>
                ))}
              </div>
            </div>

            <div className="w-32 space-y-1.5">
              <Label htmlFor="custom-days">Custom (1–365)</Label>
              <Input
                id="custom-days"
                type="number"
                min={1}
                max={365}
                value={supplyDays}
                onChange={(e) => setSupplyDays(Math.max(1, Math.min(365, Number(e.target.value) || 1)))}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-xl border border-border px-4 py-3">
              <div>
                <p className="text-sm font-semibold">Low-Stock Only</p>
                <p className="text-xs text-muted-foreground">Only include medications near refill threshold</p>
              </div>
              <Switch checked={lowStockOnly} onCheckedChange={setLowStockOnly} />
            </div>

            <div className="flex items-center justify-between rounded-xl border border-border px-4 py-3">
              <div>
                <p className="text-sm font-semibold">Consolidate All Family Profiles</p>
                <p className="text-xs text-muted-foreground">Combine prescriptions into one pharmacy trip</p>
              </div>
              <Switch checked={allProfiles} onCheckedChange={setAllProfiles} />
            </div>
          </div>
        </CardContent>
      </Card>

      {items.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag className="h-7 w-7" />}
          title="No medications match this refill filter"
          description="Turn off Low-Stock Only or add active medications to compute refill quantities."
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <Card key={item.medicineId}>
              <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3.5">
                  <PillVisual shape={item.pillShape} color={item.pillColor} size={46} />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold">{item.medicationName}</p>
                      <Badge variant="secondary">{item.profileName}</Badge>
                      {item.lowStock ? <Badge variant="destructive">Low Stock</Badge> : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatDosageDisplay(item.dosage, item.dosageUnit)} · Current stock:{" "}
                      {item.currentStock !== null ? formatStockQuantity(item.currentStock) : "Untracked"}
                    </p>
                  </div>
                </div>

                <div className="text-left sm:text-right">
                  <p className="text-lg font-bold text-primary">
                    Order {item.recommendedOrderQuantity} units
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {supplyDays}-day need: {item.requiredQuantity} units
                  </p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
