"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { useTheme } from "next-themes";
import {
  CalendarDays,
  Cloud,
  Contrast,
  Home,
  LineChart,
  LogOut,
  Monitor,
  Moon,
  Pill,
  Plus,
  Settings,
  ShoppingBag,
  Sun,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAccessibility } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { api } from "@/trpc/react";

interface PortalShellProps {
  userName: string;
  userEmail: string;
  children: React.ReactNode;
}

const SIDEBAR_ITEMS = [
  { href: "/dashboard", label: "Today", icon: Home },
  { href: "/schedule", label: "Schedule & History", icon: CalendarDays },
  { href: "/medicines", label: "Medicines", icon: Pill },
  { href: "/analytics", label: "Analytics", icon: LineChart },
  { href: "/pharmacy", label: "Pharmacy Order", icon: ShoppingBag },
  { href: "/profiles", label: "Profiles", icon: Users },
  { href: "/sync", label: "Sync & Privacy", icon: Cloud },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export function PortalShell({ userName, userEmail, children }: PortalShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const { strongBorders, setStrongBorders } = useAccessibility();

  const utils = api.useUtils();
  const profilesQuery = api.profile.list.useQuery();
  const syncStatusQuery = api.sync.status.useQuery();
  const setCurrentMutation = api.profile.setCurrent.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.profile.list.invalidate(),
        utils.medication.invalidate(),
        utils.schedule.invalidate(),
        utils.analytics.invalidate(),
      ]);
      toast.success("Switched active profile");
    },
  });

  const profiles = profilesQuery.data ?? [];
  const activeProfile = profiles.find((p) => p.isCurrentUser) ?? profiles[0] ?? null;

  const unresolvedConflicts = syncStatusQuery.data?.unresolvedConflictCount ?? 0;
  const activeDevices = syncStatusQuery.data?.activeDeviceCount ?? 0;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-sidebar-border bg-sidebar lg:flex lg:flex-col">
          <div className="flex h-16 items-center gap-2.5 border-b border-sidebar-border px-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
              <Pill className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-base font-bold tracking-tight leading-none">Dozync</p>
              <p className="mt-0.5 text-xs text-muted-foreground">Web Companion</p>
            </div>
          </div>

          <div className="p-4">
            <Button asChild className="w-full justify-center dozync-squircle">
              <Link href="/medicines/new">
                <Plus className="h-4 w-4" />
                Add Medicine
              </Link>
            </Button>
          </div>

          <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-3 pb-4">
            {SIDEBAR_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-primary-container text-primary-container-foreground font-semibold"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.href === "/sync" && unresolvedConflicts > 0 ? (
                    <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                      {unresolvedConflicts}
                    </Badge>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <div className="border-t border-sidebar-border p-4">
            <div className="rounded-xl bg-muted/60 p-3">
              <p className="truncate text-xs font-semibold text-foreground">{userName}</p>
              <p className="truncate text-xs text-muted-foreground">{userEmail}</p>
              <div className="mt-2 flex items-center justify-between">
                <Link
                  href="/sync"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                >
                  <Cloud className="h-3.5 w-3.5" />
                  {activeDevices > 0 ? `${activeDevices} device(s) linked` : "Opt-in sync ready"}
                </Link>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Bar */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-1 border-b border-border bg-card/95 px-2 backdrop-blur-xs sm:gap-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-1 sm:gap-3">
              <Link href="/dashboard" className="flex items-center gap-2 lg:hidden">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                  <Pill className="h-4 w-4" />
                </div>
                <span className="font-bold tracking-tight">Dozync</span>
              </Link>

              {/* Active Profile Switcher */}
              {activeProfile ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" aria-label={"Switch profile: " + activeProfile.fullName} className="min-w-0 gap-1 rounded-xl px-1.5 sm:gap-2 sm:px-3">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-container text-[11px] font-bold text-primary">
                        {activeProfile.fullName.charAt(0).toUpperCase()}
                      </span>
                      <span className="hidden min-w-0 max-w-[200px] truncate sm:inline">
                        {activeProfile.fullName}
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuLabel>Switch Family Profile</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {profiles.map((profile) => (
                      <DropdownMenuItem
                        key={profile.profileId}
                        onClick={() => {
                          if (profile.profileId !== activeProfile.profileId) {
                            setCurrentMutation.mutate({ profileId: profile.profileId });
                          }
                        }}
                      >
                        <span className="flex-1 truncate font-medium">{profile.fullName}</span>
                        {profile.profileId === activeProfile.profileId ? (
                          <Badge variant="default" className="text-[10px]">
                            Active
                          </Badge>
                        ) : null}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => router.push("/profiles")}>
                      <Users className="h-4 w-4" />
                      Manage profiles
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <Button
                variant={strongBorders ? "secondary" : "ghost"}
                size="icon"
                onClick={() => {
                  setStrongBorders(!strongBorders);
                  toast.info(!strongBorders ? "Strong Borders enabled" : "Strong Borders disabled");
                }}
                aria-label="Toggle strong borders accessibility mode"
                title="Strong Borders (High Contrast)"
              >
                <Contrast className="h-4 w-4" />
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label="Change color theme">
                    {theme === "dark" ? (
                      <Moon className="h-4 w-4" />
                    ) : theme === "light" ? (
                      <Sun className="h-4 w-4" />
                    ) : (
                      <Monitor className="h-4 w-4" />
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Appearance</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setTheme("light")}>
                    <Sun className="h-4 w-4" /> Light
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setTheme("dark")}>
                    <Moon className="h-4 w-4" /> Dark
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setTheme("system")}>
                    <Monitor className="h-4 w-4" /> System
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                variant="ghost"
                size="sm"
                onClick={() => signOut({ callbackUrl: "/login" })}
                aria-label="Sign out"
                className="text-muted-foreground hover:text-foreground"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            </div>
          </header>

          {/* Main Route Content */}
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 sm:px-6 lg:pb-8">
            {children}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Navigation — Mirrors Android CustomNavigationBar with Squircle Center Add */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/98 px-2 pb-[env(safe-area-inset-bottom)] pt-1.5 backdrop-blur-sm lg:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-6 items-center">
          <MobileNavLink href="/dashboard" label="Home" icon={Home} active={pathname === "/dashboard"} />
          <MobileNavLink
            href="/schedule"
            label="Schedule"
            icon={CalendarDays}
            active={pathname.startsWith("/schedule")}
          />
          <div className="flex justify-center">
            <Link
              href="/medicines/new"
              aria-label="Add New Medicine"
              className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md transition-transform active:scale-95"
            >
              <Plus className="h-6 w-6" />
            </Link>
          </div>
          <MobileNavLink
            href="/medicines"
            label="Medicines"
            icon={Pill}
            active={pathname.startsWith("/medicines") && pathname !== "/medicines/new"}
          />
          <MobileNavLink
            href="/analytics"
            label="Analytics"
            icon={LineChart}
            active={pathname.startsWith("/analytics")}
          />
          <MobileNavLink
            href="/settings"
            label="Settings"
            icon={Settings}
            active={
              pathname.startsWith("/settings") ||
              pathname.startsWith("/sync") ||
              pathname.startsWith("/profiles") ||
              pathname.startsWith("/pharmacy")
            }
          />
        </div>
      </nav>
    </div>
  );
}

function MobileNavLink({
  href,
  label,
  icon: Icon,
  active,
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-medium",
        active ? "text-primary" : "text-muted-foreground",
      )}
    >
      <Icon className="h-5 w-5" />
      <span>{label}</span>
    </Link>
  );
}
