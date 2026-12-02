import type { ReactNode } from "react";

interface EmptyStateProps {
  children: ReactNode;
  className?: string;
}

/** Shared "nothing here yet" panel — replaces the ~20 independently
 *  hand-written "No ... found" blocks scattered across hub tabs. */
export default function EmptyState({ children, className = "" }: EmptyStateProps) {
  return (
    <div className={`rounded-[14px] border border-dashed border-line-strong p-6 text-sm text-ink-3 ${className}`}>
      {children}
    </div>
  );
}
