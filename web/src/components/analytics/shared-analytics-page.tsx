"use client";

import * as React from "react";
import { SharedAnalyticsView } from "./shared-analytics-view";

// Keep the bearer token in the URL fragment, not in server/proxy access logs.
export function SharedAnalyticsPage() {
  const [token, setToken] = React.useState<string | null>(null);
  React.useEffect(() => {
    const read = () => setToken(window.location.hash.slice(1));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  if (token === null) return <main className="min-h-screen" aria-busy="true" />;
  return <SharedAnalyticsView key={token} token={token} />;
}