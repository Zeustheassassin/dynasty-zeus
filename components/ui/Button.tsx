"use client";
import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "link";
type Size = "sm" | "md" | "none";

// The R0 buttons: one gold button a card (primary), outline for the rest (secondary), quiet text
// for Discard / Cancel (ghost). Danger is an outline with red text: the action loses something.
const VARIANT: Record<Variant, string> = {
  primary: "rounded-[9px] border border-gold bg-gold text-ground hover:bg-amber-300 hover:border-amber-300",
  secondary: "rounded-[9px] border border-line-strong text-ink hover:border-ink-3 hover:bg-raised",
  ghost: "rounded-[9px] border border-transparent text-ink-2 hover:text-ink",
  danger: "rounded-[9px] border border-line-strong text-bad hover:border-bad/60",
  link: "text-ink-2 underline-offset-2 hover:text-white hover:underline",
};

// 34px on a computer, 44px tap targets on a phone (R0); "sm" is the compact in-row size.
const SIZE: Record<Size, string> = {
  sm: "h-8 px-3 text-[12px] sm:h-7",
  md: "h-11 px-3.5 text-[13px] sm:h-[34px]",
  none: "",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

/** The classes a Button of this variant and size has: for a plain <button> (or a link) that should look like one
 *  without being rebuilt as one (site revamp R16's sweep of hand-styled buttons). */
export function buttonClass(variant: Variant = "secondary", size: Size = "md"): string {
  return `inline-flex items-center justify-center gap-1.5 font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-ground disabled:pointer-events-none disabled:opacity-50 ${VARIANT[variant]} ${SIZE[size]}`;
}

/** Shared button primitive (restyled to R0 in site revamp R2) — variants/sizes cover the app's existing button
 *  shapes (pill actions, plain text links) so call sites stop hand-rolling
 *  Tailwind classes per instance. Focus ring is built in since most
 *  hand-rolled buttons in the app have hover feedback but no focus state. */
export default function Button({
  variant = "secondary",
  size = "md",
  className = "",
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`${buttonClass(variant, size)} ${className}`}
      {...rest}
    />
  );
}
