import { MedicineForm } from "@/components/medicines/medicine-form";

export default function NewMedicinePage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Add Medication</h1>
        <p className="text-sm text-muted-foreground">
          Configure dosage, recurrence schedule, stock tracking, and pill appearance.
        </p>
      </div>
      <MedicineForm mode="create" />
    </div>
  );
}
