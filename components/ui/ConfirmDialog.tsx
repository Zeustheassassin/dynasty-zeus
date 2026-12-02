"use client";
// An in-app confirm in place of the browser's pop-up (the R0 rules board: "Confirms open in the
// app, never as a browser pop-up"). Built in R1 for Disconnect Sleeper; R2 moves the rest over.
import { useEffect, useRef } from "react";
import { useModalBehavior } from "../../lib/hooks/useModalBehavior";

export default function ConfirmDialog({
  title, body, confirmLabel, cancelLabel = "Cancel", danger = false, onConfirm, onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** The action loses something (red text on the confirm button). */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useModalBehavior(onCancel);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancelRef.current?.focus(); }, []);
  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-black/60 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
        className="w-full max-w-sm rounded-[14px] border border-line-strong bg-raised p-[18px] shadow-[0_18px_40px_rgba(0,0,0,.45)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-title" className="font-semibold text-ink">{title}</h2>
        <p id="confirm-body" className="mt-2 text-[13px] leading-relaxed text-ink-2">{body}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="h-[34px] rounded-[9px] px-3.5 text-[13px] font-semibold text-ink-2 hover:text-ink"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`h-[34px] rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold hover:border-ink-3 ${danger ? "text-bad" : "text-ink"}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
