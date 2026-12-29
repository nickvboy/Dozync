"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type ColumnDef,
  type SortingState,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  Columns3,
  Edit3,
  PackagePlus,
  Pill,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import type { DosageUnit, PillShape } from "@/lib/domain/constants";
import {
  formatDosageDisplay,
  formatFrequencyDisplay,
  formatStockQuantity,
  formatTimeDisplay,
} from "@/lib/domain/recurrence";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PillVisual } from "@/components/ui/pill-visual";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type RouterOutputs } from "@/trpc/react";

type MedicineRow = RouterOutputs["medication"]["list"][number];

export function MedicinesRoster() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab") === "archived" ? "archived" : "active";

  const utils = api.useUtils();
  const profilesQuery = api.profile.list.useQuery();
  const activeProfile =
    profilesQuery.data?.find((p) => p.isCurrentUser) ?? profilesQuery.data?.[0] ?? null;

  const [search, setSearch] = React.useState(searchParams.get("q") ?? "");
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = React.useState<Record<string, boolean>>({});
  const [refillTarget, setRefillTarget] = React.useState<MedicineRow | null>(null);
  const [refillAmount, setRefillAmount] = React.useState("30");
  const [deleteTarget, setDeleteTarget] = React.useState<MedicineRow | null>(null);

  const medsQuery = api.medication.list.useQuery(
    {
      profileId: activeProfile?.profileId,
      includeArchived: true,
      search: search.trim() || undefined,
    },
    { enabled: Boolean(activeProfile?.profileId) },
  );

  const bulkArchiveMutation = api.medication.bulkArchive.useMutation({
    onSuccess: async (res, vars) => {
      setRowSelection({});
      await Promise.all([utils.medication.invalidate(), utils.schedule.invalidate()]);
      toast.success(
        `${res.updatedCount} medication(s) ${vars.isArchived ? "discontinued" : "restored"}`,
      );
    },
    onError: (err) => toast.error(err.message),
  });

  const refillMutation = api.medication.refill.useMutation({
    onSuccess: async () => {
      await utils.medication.invalidate();
      toast.success("Stock refilled");
      setRefillTarget(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = api.medication.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.medication.invalidate(), utils.schedule.invalidate()]);
      toast.success("Medication removed");
      setDeleteTarget(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const filteredData = React.useMemo(() => {
    const all = medsQuery.data ?? [];
    return all.filter((m) => (tabParam === "archived" ? m.isArchived : !m.isArchived));
  }, [medsQuery.data, tabParam]);

  const columns = React.useMemo<ColumnDef<MedicineRow>[]>(
    () => [
      {
        id: "select",
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && "indeterminate")
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(Boolean(value))}
            aria-label="Select all medications"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={`Select ${row.original.medicationName}`}
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: "medicationName",
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Medication
            <ArrowUpDown className="h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => {
          const med = row.original;
          return (
            <div className="flex items-center gap-3">
              <PillVisual shape={med.pillShape as PillShape} color={med.pillColor} size={40} />
              <div className="min-w-0">
                <p className="font-bold text-foreground">{med.medicationName}</p>
                {med.notes ? (
                  <p className="max-w-[220px] truncate text-xs text-note-amber">{med.notes}</p>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        id: "dosage",
        header: "Dosage",
        cell: ({ row }) =>
          formatDosageDisplay(row.original.dosage, row.original.dosageUnit as DosageUnit),
      },
      {
        id: "schedule",
        header: "Schedule",
        cell: ({ row }) => {
          const med = row.original;
          return (
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {formatFrequencyDisplay(med.frequency, med.timesPerDay)}
              </p>
              {med.scheduledTimes.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {med.scheduledTimes.map((t) => (
                    <Badge key={t} variant="default" className="px-1.5 py-0 text-[11px]">
                      {formatTimeDisplay(
                        t,
                        (activeProfile?.timeFormat as "SYSTEM" | "HOUR_12" | "HOUR_24") ?? "HOUR_12",
                      )}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: "currentStock",
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Stock
            <ArrowUpDown className="h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => {
          const med = row.original;
          if (med.currentStock === null) {
            return <span className="text-xs text-muted-foreground">Not tracked</span>;
          }
          return (
            <Badge variant={med.lowStock ? "destructive" : "success"}>
              {formatStockQuantity(med.currentStock)} left
            </Badge>
          );
        },
      },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => {
          const med = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setRefillTarget(med);
                  setRefillAmount("30");
                }}
                title="Quick Refill"
              >
                <PackagePlus className="h-4 w-4" />
              </Button>
              <Button size="sm" variant="ghost" asChild title="Edit">
                <Link href={`/medicines/${med.medicineId}/edit`}>
                  <Edit3 className="h-4 w-4" />
                </Link>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setDeleteTarget(med)}
                title="Delete"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          );
        },
      },
    ],
    [activeProfile?.timeFormat],
  );

  const table = useReactTable({
    data: filteredData,
    columns,
    getRowId: (row) => row.medicineId,
    state: { sorting, columnVisibility, rowSelection },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  const selectedIds = Object.keys(rowSelection).filter((id) => rowSelection[id]);

  if (profilesQuery.isLoading || medsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  const activeCount = (medsQuery.data ?? []).filter((m) => !m.isArchived).length;
  const archivedCount = (medsQuery.data ?? []).filter((m) => m.isArchived).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Medicines</h1>
          <p className="text-sm text-muted-foreground">
            Manage prescriptions, dosages, stock inventory, and discontinued regimens for{" "}
            {activeProfile?.fullName ?? "your profile"}.
          </p>
        </div>
        <Button asChild>
          <Link href="/medicines/new">
            <Plus className="h-4 w-4" />
            Add Medicine
          </Link>
        </Button>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={tabParam}
          onValueChange={(v) => {
            setRowSelection({});
            router.replace(`/medicines?tab=${v}`);
          }}
        >
          <TabsList>
            <TabsTrigger value="active">Active ({activeCount})</TabsTrigger>
            <TabsTrigger value="archived">Discontinued ({archivedCount})</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search medications or notes..."
              className="pl-9"
            />
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Columns3 className="h-4 w-4" />
                Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {table
                .getAllColumns()
                .filter((col) => col.getCanHide())
                .map((col) => (
                  <DropdownMenuCheckboxItem
                    key={col.id}
                    checked={col.getIsVisible()}
                    onCheckedChange={(val) => col.toggleVisibility(Boolean(val))}
                  >
                    {col.id}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 ? (
        <div className="flex items-center justify-between rounded-xl border border-primary/30 bg-primary-container/60 px-4 py-2.5">
          <span className="text-sm font-semibold text-primary-container-foreground">
            {selectedIds.length} medication(s) selected
          </span>
          <Button
            size="sm"
            variant="default"
            disabled={bulkArchiveMutation.isPending}
            onClick={() =>
              bulkArchiveMutation.mutate({
                medicineIds: selectedIds,
                isArchived: tabParam === "active",
              })
            }
          >
            {tabParam === "active" ? (
              <>
                <Archive className="h-3.5 w-3.5" /> Discontinue Selected
              </>
            ) : (
              <>
                <ArchiveRestore className="h-3.5 w-3.5" /> Restore Selected
              </>
            )}
          </Button>
        </div>
      ) : null}

      {/* Data Table */}
      {filteredData.length === 0 ? (
        <EmptyState
          icon={<Pill className="h-7 w-7" />}
          title={
            tabParam === "archived"
              ? "No discontinued medications"
              : "No active medications match your filter"
          }
          description={
            tabParam === "archived"
              ? "Archived prescriptions keep all historical adherence logs intact."
              : "Add a medication or clear your search query to view your regimen."
          }
          action={
            tabParam === "active" ? (
              <Button asChild>
                <Link href="/medicines/new">
                  <Plus className="h-4 w-4" />
                  Add Medicine
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((header) => (
                    <TableHead key={header.id}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.map((row) => (
                <TableRow key={row.id} data-state={row.getIsSelected() ? "selected" : undefined}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Page {table.getState().pagination.pageIndex + 1} of {Math.max(1, table.getPageCount())} ·{" "}
              {filteredData.length} total
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Refill Dialog */}
      <Dialog open={Boolean(refillTarget)} onOpenChange={(o) => !o && setRefillTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Quick Refill — {refillTarget?.medicationName}</DialogTitle>
            <DialogDescription>
              Current stock:{" "}
              {refillTarget?.currentStock !== null && refillTarget?.currentStock !== undefined
                ? formatStockQuantity(refillTarget.currentStock)
                : "0"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {["15", "30", "60", "90"].map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  size="sm"
                  variant={refillAmount === preset ? "default" : "outline"}
                  onClick={() => setRefillAmount(preset)}
                >
                  +{preset}
                </Button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refill-qty">Units to add</Label>
              <Input
                id="refill-qty"
                type="number"
                step="any"
                min="0.5"
                value={refillAmount}
                onChange={(e) => setRefillAmount(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefillTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={refillMutation.isPending}
              onClick={() => {
                if (!refillTarget) return;
                const qty = Number(refillAmount);
                if (!qty || qty <= 0) {
                  toast.error("Enter a positive refill quantity");
                  return;
                }
                refillMutation.mutate({ medicineId: refillTarget.medicineId, addedAmount: qty });
              }}
            >
              Add Stock
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.medicationName}?</AlertDialogTitle>
            <AlertDialogDescription>
              This creates a sync tombstone for this medication and clears future pending slots.
              Completed historical dose entries are preserved for your adherence log. Consider
              discontinuing instead if you only stopped taking it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!deleteTarget) return;
                deleteMutation.mutate({ medicineId: deleteTarget.medicineId });
              }}
            >
              Delete Medication
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
