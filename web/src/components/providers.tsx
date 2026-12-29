"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { Toaster } from "sonner";
import { TRPCReactProvider } from "@/trpc/react";

interface AccessibilityContextValue {
  strongBorders: boolean;
  setStrongBorders: (enabled: boolean) => void;
}

const AccessibilityContext = React.createContext<AccessibilityContextValue>({
  strongBorders: false,
  setStrongBorders: () => {},
});

export function useAccessibility() {
  return React.useContext(AccessibilityContext);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [strongBorders, setStrongBordersState] = React.useState(false);

  React.useEffect(() => {
    const saved = window.localStorage.getItem("dozync_strong_borders");
    if (saved === "true") {
      setStrongBordersState(true);
      document.documentElement.dataset.strongBorders = "true";
    }
  }, []);

  const setStrongBorders = React.useCallback((enabled: boolean) => {
    setStrongBordersState(enabled);
    window.localStorage.setItem("dozync_strong_borders", enabled ? "true" : "false");
    document.documentElement.dataset.strongBorders = enabled ? "true" : "false";
  }, []);

  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <AccessibilityContext.Provider value={{ strongBorders, setStrongBorders }}>
        <TRPCReactProvider>
          {children}
          <Toaster richColors position="bottom-right" />
        </TRPCReactProvider>
      </AccessibilityContext.Provider>
    </NextThemesProvider>
  );
}
