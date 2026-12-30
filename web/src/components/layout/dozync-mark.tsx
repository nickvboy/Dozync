import { cn } from "@/lib/utils";

export function DozyncMark({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-flex size-9 shrink-0 select-none", className)} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/dozync-mark-light.png"
        alt=""
        width={64}
        height={64}
        className="size-full object-contain dark:hidden"
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/dozync-mark-dark.png"
        alt=""
        width={64}
        height={64}
        className="hidden size-full object-contain dark:block"
      />
    </span>
  );
}
