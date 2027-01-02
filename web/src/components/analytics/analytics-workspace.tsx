"use client";

import * as React from "react";
import { AnalyticsDashboard, type DashboardData } from "./dashboard-content";
import { DoseDayDetails } from "./dose-day-details";
import { type AnalyticsAccess } from "./analytics-access";
import { dateInTimeZone, type AnalyticsRange } from "@/lib/domain/analytics-ranges";

// One widget tree for both signed-in and shared views. Owner-only actions are
// passed separately; all read-only widgets and interactions live here.
export function AnalyticsWorkspace({
  data, range, onRangeChange, profileName, access, actions, shared = false,
}: {
  data: DashboardData; range: AnalyticsRange; onRangeChange: (range: AnalyticsRange) => void;
  profileName: string; access: AnalyticsAccess; actions?: React.ReactNode; shared?: boolean;
}) {
  const [detailDay, setDetailDay] = React.useState("");
  const today = dateInTimeZone(new Date(data.updatedAt), data.timeZone);
  const selectedDay = detailDay || today;
  return (
    <AnalyticsDashboard data={data} range={range} onRangeChange={onRangeChange}
      profileName={profileName} actions={actions} shared={shared} selectedDay={selectedDay}
      onSelectDay={(day) => {
        setDetailDay(day);
        document.getElementById("dose-day-details")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
      details={<DoseDayDetails access={access} date={selectedDay} today={today}
        timeZone={data.timeZone} onDateChange={setDetailDay} />} />
  );
}