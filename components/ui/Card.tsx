"use client";
import type { HTMLAttributes, ReactNode } from "react";
import { ELEVATION } from "../../lib/uiTheme";

type Padding = "sm" | "md" | "lg";

const PADDING: Record<Padding, string> = {
  sm: "px-4 py-3",
  md: "p-4",
  lg: "p-5",
};

// R0 card: 14px radius, a 1px line, no shadow.
const BASE = "rounded-[14px] border border-line bg-card";

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  padding?: Padding;
  elevated?: boolean;
}

/** Shared card shell — replaces the `rounded-2xl/3xl border border-slate-800
 *  bg-slate-900` pattern duplicated across dashboard/alert panels. */
export function Card({ children, padding = "md", elevated = false, className = "", ...rest }: CardProps) {
  return (
    <div className={`${BASE} ${PADDING[padding]} ${elevated ? ELEVATION.raised : ""} ${className}`} {...rest}>
      {children}
    </div>
  );
}
