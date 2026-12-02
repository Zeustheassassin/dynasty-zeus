"use client";
// The app's confirms, notices and copy boxes, opened in the app instead of the browser's
// confirm() / alert() / prompt() (site revamp R2, the R0 rule "Confirms open in the app, never
// as a browser pop-up"). One dialog at a time; a second request waits for the first to close.
//
//   const confirm = useConfirm();
//   if (!(await confirm({ title: "Delete this snapshot?", body: "This cannot be undone.", confirmLabel: "Delete", danger: true }))) return;
//
// Outside the provider (a component rendered on its own in a test) the browser's own pop-ups
// are used, called synchronously, so tests that stub window.confirm keep working.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import ConfirmDialog from "../components/ui/ConfirmDialog";

export interface ConfirmOptions {
  title: string;
  body?: string;
  /** The button that goes ahead ("Delete", "Add anyway"). */
  confirmLabel: string;
  cancelLabel?: string;
  /** The action loses something: red text on the button. */
  danger?: boolean;
}

export interface NoticeOptions {
  title: string;
  body?: string;
  /** Shown selected in a read-only box to copy by hand. */
  copyText?: string;
  /** Default "OK". */
  okLabel?: string;
}

type Request =
  | { id: number; kind: "confirm"; opts: ConfirmOptions; resolve: (ok: boolean) => void }
  | { id: number; kind: "notice"; opts: NoticeOptions; resolve: () => void };

interface ConfirmApi {
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  notice: (opts: NoticeOptions) => Promise<void>;
}

const ConfirmCtx = createContext<ConfirmApi | null>(null);

const asText = (title: string, body?: string) => (body ? `${title}\n\n${body}` : title);

const FALLBACK: ConfirmApi = {
  confirm: (opts) => Promise.resolve(typeof window !== "undefined" ? window.confirm(asText(opts.title, opts.body)) : false),
  notice: (opts) => {
    if (typeof window !== "undefined") {
      if (opts.copyText != null) window.prompt(asText(opts.title, opts.body), opts.copyText);
      else window.alert(asText(opts.title, opts.body));
    }
    return Promise.resolve();
  },
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<Request[]>([]);
  const nextId = useRef(0);
  // Requests already answered, so a double close settles each exactly once.
  const settled = useRef(new Set<number>());

  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setQueue((q) => [...q, { id: ++nextId.current, kind: "confirm", opts, resolve }])),
    [],
  );
  const notice = useCallback(
    (opts: NoticeOptions) =>
      new Promise<void>((resolve) => setQueue((q) => [...q, { id: ++nextId.current, kind: "notice", opts, resolve }])),
    [],
  );
  const api = useMemo<ConfirmApi>(() => ({ confirm, notice }), [confirm, notice]);

  const current = queue[0] ?? null;
  const close = (ok: boolean) => {
    if (!current || settled.current.has(current.id)) return;
    settled.current.add(current.id);
    if (current.kind === "confirm") current.resolve(ok);
    else current.resolve();
    setQueue((q) => q.filter((r) => r.id !== current.id));
  };

  return (
    <ConfirmCtx.Provider value={api}>
      {children}
      {current?.kind === "confirm" && (
        <ConfirmDialog
          key={current.id}
          title={current.opts.title}
          body={current.opts.body ?? ""}
          confirmLabel={current.opts.confirmLabel}
          cancelLabel={current.opts.cancelLabel ?? "Cancel"}
          danger={current.opts.danger}
          onConfirm={() => close(true)}
          onCancel={() => close(false)}
        />
      )}
      {current?.kind === "notice" && (
        <ConfirmDialog
          key={current.id}
          title={current.opts.title}
          body={current.opts.body ?? ""}
          copyText={current.opts.copyText}
          confirmLabel={current.opts.okLabel ?? "OK"}
          cancelLabel={null}
          onConfirm={() => close(true)}
          onCancel={() => close(false)}
        />
      )}
    </ConfirmCtx.Provider>
  );
}

export type UseConfirmReturn = ConfirmApi["confirm"];
export type UseNoticeReturn = ConfirmApi["notice"];

/** Ask before going ahead; resolves true when the user confirms. */
export function useConfirm(): UseConfirmReturn {
  return (useContext(ConfirmCtx) ?? FALLBACK).confirm;
}

/** Tell the user something (one OK button), optionally with text to copy by hand. */
export function useNotice(): UseNoticeReturn {
  return (useContext(ConfirmCtx) ?? FALLBACK).notice;
}
