"use client";
// Every hover note in the app opens on a tap too (site revamp R2; the R0 rules board: "so every
// note works on a phone"). The app has ~550 notes written as a `title` on an element; a phone
// never shows those. This one layer, mounted once in the root layout, shows them in the app's
// note style instead of the browser's:
//   - with a mouse: hover for a moment and the note opens; the browser's own tooltip is held back
//     (the title moves to data-dz-title while the pointer is on it and is put back after);
//   - on a phone: tap anything with a note that isn't itself a button, link or field and the
//     note opens under it; tap again or anywhere else to close. A tap on a button still does
//     what the button does.
// New screens use the explicit "i" note (components/ui/Note.tsx) for anything that needs
// explaining; this keeps the older notes working until their screens are rebuilt.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { NotePopover } from "../ui/Note";

const INTERACTIVE = "button, a[href], input, select, textarea, label, summary, [role=button], [role=tab], [role=menuitem], [role=link], [role=checkbox], [role=switch], [contenteditable=true]";
const HOVER_DELAY_MS = 350;

interface Shown {
  text: string;
  rect: DOMRect;
  /** Opened by a tap: stays until the next tap. */
  pinned: boolean;
  el: Element;
}

function noteOf(el: Element): string | null {
  const t = el.getAttribute("title") ?? (el as HTMLElement).dataset?.dzTitle ?? null;
  return t && t.trim() ? t : null;
}

/** Hold the browser's tooltip back while the app shows its own. */
function stash(el: HTMLElement) {
  const t = el.getAttribute("title");
  if (t != null) {
    el.dataset.dzTitle = t;
    el.removeAttribute("title");
  }
}

function restore(el: HTMLElement) {
  const t = el.dataset.dzTitle;
  if (t == null) return;
  // React may have set a new title meanwhile; keep the newer one.
  if (!el.hasAttribute("title")) el.setAttribute("title", t);
  delete el.dataset.dzTitle;
}

export default function TitleNotes() {
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  useEffect(() => { shownRef.current = shown; }, [shown]);

  useEffect(() => {
    let hoverEl: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastPointer = "mouse";

    const clearTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const leaveHover = () => {
      clearTimer();
      if (hoverEl) restore(hoverEl);
      hoverEl = null;
      setShown((s) => (s && !s.pinned ? null : s));
    };

    const onPointerDown = (e: PointerEvent) => {
      lastPointer = e.pointerType;
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const el = (e.target as Element | null)?.closest?.("[title]") as HTMLElement | null;
      if (!el || el === hoverEl) return;
      if (hoverEl) leaveHover();
      const text = noteOf(el);
      if (!text) return;
      hoverEl = el;
      stash(el);
      timer = setTimeout(() => {
        if (hoverEl === el && el.isConnected) setShown({ text, rect: el.getBoundingClientRect(), pinned: false, el });
      }, HOVER_DELAY_MS);
    };

    const onPointerOut = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !hoverEl) return;
      const to = e.relatedTarget as Node | null;
      if (to && hoverEl.contains(to)) return;
      leaveHover();
    };

    const onClick = (e: MouseEvent) => {
      if (lastPointer !== "touch" && lastPointer !== "pen") return;
      const target = e.target as Element | null;
      if (!target?.closest) return;
      // A tap on a button, link or field does what it does; close any open note.
      if (target.closest(INTERACTIVE)) {
        setShown(null);
        return;
      }
      const el = target.closest("[title], [data-dz-title]");
      const text = el ? noteOf(el) : null;
      if (!el || !text) {
        setShown(null);
        return;
      }
      const cur = shownRef.current;
      if (cur?.pinned && cur.el === el) setShown(null);
      else setShown({ text, rect: el.getBoundingClientRect(), pinned: true, el });
    };

    const close = () => setShown(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      clearTimer();
      if (hoverEl) restore(hoverEl);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, []);

  // Place the note under its element (over it when there's no room below), inside the screen.
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!shown || !boxRef.current) return;
    const box = boxRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const below = shown.rect.bottom + 8;
    const top = below + box.height > vh - 8 && shown.rect.top - 8 - box.height > 8 ? shown.rect.top - 8 - box.height : below;
    const left = Math.min(Math.max(8, shown.rect.left), Math.max(8, vw - box.width - 8));
    setPos({ top, left });
  }, [shown]);

  if (!shown) return null;
  return (
    <div
      ref={boxRef}
      className="pointer-events-none fixed z-[130]"
      style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
    >
      <NotePopover>{shown.text}</NotePopover>
    </div>
  );
}
