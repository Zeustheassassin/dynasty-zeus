"use client";
// Tap to open a note (site revamp R0 rules board, built in R2): a small "i" that opens a short
// explanation beside it, on a phone as well as a computer. Tap again, tap elsewhere or press
// Escape to close. Use it beside a label whose meaning isn't obvious ("Max PF").
//
// The older hover notes (a `title` on an element) are handled app-wide by TitleNotes, so they
// open on a tap too; new screens use this part instead.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function NotePopover({ heading, children, id }: { heading?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <span
      id={id}
      role="tooltip"
      className="block max-w-[320px] rounded-xl border border-line-strong bg-raised px-4 py-3 text-left text-[13px] font-normal normal-case leading-relaxed tracking-normal text-ink-2 shadow-[0_18px_40px_rgba(0,0,0,.45)]"
    >
      {heading && <span className="mb-1 block font-semibold text-ink">{heading}</span>}
      <span className="block whitespace-pre-line">{children}</span>
    </span>
  );
}

export default function Note({
  label, heading, children, align = "left", className = "",
}: {
  /** What the note explains, for screen readers ("What is Max PF"). */
  label: string;
  /** A bold first line in the note (usually the term itself). */
  heading?: ReactNode;
  children: ReactNode;
  /** Which edge of the "i" the note lines up with (right for a note near the right edge). */
  align?: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; right: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <span ref={wrapRef} className={`inline-flex align-middle ${className}`}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setPos({ top: r.bottom + 8, left: Math.max(8, r.left), right: Math.max(8, window.innerWidth - r.right) });
          setOpen((o) => !o);
        }}
        className={`inline-grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border text-[12px] font-semibold leading-none transition-colors ${open ? "border-ink-3 text-white" : "border-line-strong text-ink-2 hover:border-ink-3 hover:text-white"}`}
      >
        i
      </button>
      {/* Drawn over the page (a portal, fixed in place) so a table's scroll box can't clip it. */}
      {open && pos && createPortal(
        <span
          className="fixed z-[130] w-max"
          style={align === "right" ? { top: pos.top, right: pos.right } : { top: pos.top, left: pos.left }}
        >
          <NotePopover id={id} heading={heading}>{children}</NotePopover>
        </span>,
        document.body,
      )}
    </span>
  );
}
