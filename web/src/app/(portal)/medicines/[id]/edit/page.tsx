import { MedicineForm } from "@/components/medicines/medicine-form";

export default async function EditMedicinePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Edit Medication</h1>
        <p className="text-sm text-muted-foreground">
          Update schedule, dosage, stock threshold, or clinical notes. Changes sync automatically.
        </p>
      </div>
      <MedicineForm mode="edit" medicineId={id} />
    </div>
  );
}
