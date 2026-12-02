"use client";
// An in-app confirm in place of the browser's pop-up (the R0 rules board: "Confirms open in the
// app, never as a browser pop-up"). Built in R1 for Disconnect Sleeper; in R2 every confirm,
// alert and prompt in the app goes through it (lib/ConfirmContext.tsx: useConfirm / useNotice).
import { useEffect, useRef } from "react";
import { useModalBehavior } from "../../lib/hooks/useModalBehavior";

export default function ConfirmDialog({
  title, body, confirmLabel, cancelLabel = "Cancel", danger = false, copyText, onConfirm, onCancel,
}: {
  title: string;
  /** Line breaks in the text are kept. */
  body: string;
  confirmLabel: string;
  /** null = a notice with one button (no Cancel). */
  cancelLabel?: string | null;
  /** The action loses something (red text on the confirm button). */
  danger?: boolean;
  /** Text to copy by hand (shown selected in a read-only box), e.g. a link the clipboard refused. */
  copyText?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useModalBehavior(onCancel);
  const firstRef = useRef<HTMLButtonElement>(null);
  const copyRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (copyRef.current) copyRef.current.select();
    else firstRef.current?.focus();
  }, []);
  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-black/60 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
        tabIndex={-1}
        className="w-full max-w-sm rounded-[14px] border border-line-strong bg-raised p-[18px] shadow-[0_18px_40px_rgba(0,0,0,.45)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-title" className="font-semibold text-ink">{title}</h2>
        {body && <p id="confirm-body" className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-ink-2">{body}</p>}
        {copyText != null && (
          <input
            ref={copyRef}
            readOnly
            value={copyText}
            aria-label="Text to copy"
            onFocus={(e) => e.currentTarget.select()}
            className="mt-3 h-[34px] w-full rounded-[9px] border border-line-strong bg-ground px-2.5 text-[13px] text-ink"
          />
        )}
        <div className="mt-4 flex justify-end gap-2">
          {cancelLabel !== null && (
            <button
              ref={firstRef}
              type="button"
              onClick={onCancel}
              className="h-11 rounded-[9px] px-3.5 text-[13px] font-semibold text-ink-2 hover:text-ink sm:h-[34px]"
            >
              {cancelLabel}
            </button>
          )}
          <button
            ref={cancelLabel === null ? firstRef : undefined}
            type="button"
            onClick={onConfirm}
            className={`h-11 rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold hover:border-ink-3 sm:h-[34px] ${danger ? "text-bad" : "text-ink"}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
