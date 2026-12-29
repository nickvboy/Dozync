import Link from "next/link";
import { redirect } from "next/navigation";
import {
  CalendarCheck,
  CloudCog,
  Pill,
  ShieldCheck,
  Smartphone,
  TrendingUp,
} from "lucide-react";
import { auth } from "@/server/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export default async function HomePage() {
  const session = await auth();
  if (session?.user?.id) {
    redirect("/dashboard");
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
              <Pill className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight text-foreground">Dozync</span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" asChild>
              <Link href="/login">Sign in</Link>
            </Button>
            <Button asChild>
              <Link href="/register">Create account</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-primary-container px-3.5 py-1 text-xs font-semibold text-primary-container-foreground">
            <ShieldCheck className="h-3.5 w-3.5" />
            Offline-First Android + Opt-In Web Companion
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-5xl">
            Your medication routine, clear and synchronized on your terms.
          </h1>
          <p className="mt-4 text-base text-muted-foreground sm:text-lg">
            Dozync Web pairs with the Android app so you can manage medications, inspect schedules
            and adherence trends, and prepare pharmacy refill orders from any browser — while
            keeping alarms, photo confirmation, location checks, and SMS strictly local to your
            phone.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Button size="lg" asChild>
              <Link href="/register">Get started</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/login">Sign in to portal</Link>
            </Button>
          </div>
        </div>

        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="pt-5">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary-container text-primary">
                <CalendarCheck className="h-5 w-5" />
              </div>
              <h2 className="font-bold text-foreground">Schedules & Dose Logs</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Track daily, cyclical, rolling, weekly, and PRN medications with clear Take, Late,
                Skip, Undo, and symptom note workflows.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary-container text-primary">
                <CloudCog className="h-5 w-5" />
              </div>
              <h2 className="font-bold text-foreground">Opt-In Two-Way Sync</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Android stays 100% functional offline. When opted in, durable outbox writes reconcile
                automatically with idempotency and conflict transparency.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary-container text-primary">
                <Smartphone className="h-5 w-5" />
              </div>
              <h2 className="font-bold text-foreground">Honest Device Boundaries</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Confirmation photos, precise locations, and contacts stay local by default. Synced
                history never replays alarms or carrier SMS.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-5">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary-container text-primary">
                <TrendingUp className="h-5 w-5" />
              </div>
              <h2 className="font-bold text-foreground">Analytics & Refills</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Visualize adherence streaks across 7–90 day windows and calculate exact pharmacy
                refill orders across multi-family profiles.
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
