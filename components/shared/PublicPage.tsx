// The frame of the pages anyone can open from a shared link (follow-up F6, 2026-12-04): the shared Big Board
// (/board/{token}) and the shared roster (/roster/{leagueId}/{rosterId}). No sidebar or top bar (the viewer isn't
// signed in), so the site's name sits above the title to say whose page this is. Colours and type are the
// site's (R0): ground, a card with a 1px line, the Barlow page title.
import type { ReactNode } from "react";
import { CARD } from "../scouting/shared/look";

// Same date on the server and in the browser (no hydration mismatch).
const UPDATED_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

/** When a shared page's rows were last saved ("Dec 7, 2026"); null for a date that doesn't read. */
export function updatedText(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : UPDATED_FMT.format(d);
}

/** The page: the site's ground, the phone's safe areas, the site's name at the top, a footer line. */
export function PublicPage({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="min-h-screen bg-ground px-4 py-6 text-ink pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <p className="mb-4 font-display text-[15px] font-bold uppercase tracking-[.12em] text-ink-3">DynastyZeus</p>
        {children}
        {footer && <footer className="mt-6 text-[12px] leading-relaxed text-ink-3">{footer}</footer>}
      </div>
    </main>
  );
}

/** The title row: the page's name in Barlow, a line of what it holds, and the Share button on the right. */
export function PublicHeader({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="break-words font-display text-[30px] font-bold uppercase leading-none tracking-[.02em] text-ink sm:text-[36px]">{title}</h1>
        {sub && <div className="mt-2 text-[13px] text-ink-3">{sub}</div>}
      </div>
      {action}
    </header>
  );
}

/** A link that leads nowhere or a page that didn't load: one small card in the middle. */
export function PublicNotice({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className={`${CARD} mx-auto mt-16 max-w-md px-5 py-5 text-center`}>
      <h1 className="text-[16px] font-semibold text-ink">{title}</h1>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">{body}</p>
      {children}
    </div>
  );
}
