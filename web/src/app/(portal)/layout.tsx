import { redirect } from "next/navigation";
import { auth } from "@/server/auth";
import { PortalShell } from "@/components/layout/portal-shell";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }

  return (
    <PortalShell userName={session.user.name} userEmail={session.user.email}>
      {children}
    </PortalShell>
  );
}
