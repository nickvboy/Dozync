import * as React from "react";
import type { PillShape } from "@/lib/domain/constants";
import { cn } from "@/lib/utils";

interface PillVisualProps {
  shape: PillShape;
  color: string;
  size?: number;
  className?: string;
}

/**
 * Renders all 10 Android Dozync pill shapes cleanly with volumetric depth,
 * mirroring patient/android/.../ui/components/PillVisual.kt.
 */
export function PillVisual({ shape, color, size = 44, className }: PillVisualProps) {
  const safeColor = /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/.test(color) ? color : "#6339B5";

  return (
    <div
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-2xl border border-border/70 bg-muted/40",
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 48 48" fill="none">
        {shape === "ROUND" && (
          <>
            <circle cx="24" cy="25" r="16" fill="black" fillOpacity="0.12" />
            <circle cx="24" cy="24" r="16" fill={safeColor} />
            <circle cx="24" cy="24" r="12.5" fill="white" fillOpacity="0.15" />
            <line
              x1="24"
              y1="14"
              x2="24"
              y2="34"
              stroke="white"
              strokeOpacity="0.55"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </>
        )}
        {shape === "CAPSULE" && (
          <g transform="rotate(-35 24 24)">
            <rect x="8" y="15" width="32" height="18" rx="9" fill={safeColor} />
            <path
              d="M24 15H31C35.9706 15 40 19.0294 40 24C40 28.9706 35.9706 33 31 33H24V15Z"
              fill="white"
              fillOpacity="0.32"
            />
            <line x1="24" y1="15" x2="24" y2="33" stroke="black" strokeOpacity="0.18" strokeWidth="1.5" />
          </g>
        )}
        {shape === "OVAL" && (
          <>
            <ellipse cx="24" cy="24" rx="18" ry="11" fill={safeColor} />
            <ellipse cx="24" cy="22" rx="13" ry="6" fill="white" fillOpacity="0.16" />
            <line
              x1="24"
              y1="16"
              x2="24"
              y2="32"
              stroke="white"
              strokeOpacity="0.55"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </>
        )}
        {shape === "LIQUID" && (
          <>
            <rect x="15" y="14" width="18" height="24" rx="5" fill={safeColor} />
            <rect x="19" y="8" width="10" height="6" rx="2" fill={safeColor} fillOpacity="0.7" />
            <rect x="18" y="21" width="12" height="10" rx="2" fill="white" fillOpacity="0.3" />
          </>
        )}
        {shape === "INHALER" && (
          <>
            <path
              d="M17 10H29V27L35 31V38H20C17.8 38 16 36.2 16 34V11C16 10.4 16.4 10 17 10Z"
              fill={safeColor}
            />
            <rect x="19" y="13" width="8" height="10" rx="2" fill="white" fillOpacity="0.3" />
          </>
        )}
        {shape === "INJECTION" && (
          <g transform="rotate(-40 24 24)">
            <rect x="14" y="19" width="20" height="10" rx="2" fill={safeColor} />
            <rect x="8" y="22.5" width="6" height="3" fill={safeColor} />
            <line x1="34" y1="24" x2="42" y2="24" stroke={safeColor} strokeWidth="2.4" strokeLinecap="round" />
            <rect x="18" y="21" width="10" height="6" fill="white" fillOpacity="0.32" />
          </g>
        )}
        {shape === "DROPS" && (
          <>
            <path
              d="M24 8C24 8 12 22 12 29.5C12 35.85 17.37 41 24 41C30.63 41 36 35.85 36 29.5C36 22 24 8 24 8Z"
              fill={safeColor}
            />
            <path
              d="M20 26C18.5 28.5 18.8 32 21 34"
              stroke="white"
              strokeOpacity="0.55"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </>
        )}
        {shape === "PATCH" && (
          <>
            <rect x="10" y="10" width="28" height="28" rx="7" fill={safeColor} />
            <rect x="16" y="16" width="16" height="16" rx="3" fill="white" fillOpacity="0.28" />
          </>
        )}
        {shape === "SPRAY" && (
          <>
            <rect x="16" y="18" width="16" height="22" rx="4" fill={safeColor} />
            <rect x="20" y="11" width="8" height="7" rx="2" fill={safeColor} fillOpacity="0.75" />
            <path
              d="M31 12L36 9M32 15H38M31 18L36 21"
              stroke={safeColor}
              strokeWidth="2"
              strokeLinecap="round"
            />
          </>
        )}
        {shape === "SACHET" && (
          <>
            <rect x="11" y="10" width="26" height="28" rx="3" fill={safeColor} />
            <line x1="11" y1="16" x2="37" y2="16" stroke="white" strokeOpacity="0.4" strokeWidth="1.5" strokeDasharray="3 2" />
            <rect x="16" y="21" width="16" height="11" rx="2" fill="white" fillOpacity="0.25" />
          </>
        )}
      </svg>
    </div>
  );
}
