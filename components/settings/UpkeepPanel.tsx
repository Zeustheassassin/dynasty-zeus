"use client";
// Settings & Upkeep → Upkeep (site revamp R17; the user's F-9 and O-7): the weekly backup's last run, the chores the
// app needs through the year with a Done mark per turn (lib/settings/upkeep.ts), and the screens used least (the
// visit counter from R1, the user's U-1: "can always revisit if things are still unvisited").
import { useMemo, useState, type ReactNode } from "react";
import { Card } from "../ui/Card";
import Button from "../ui/Button";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import { BACKUP_LATE_DAYS, upkeepList, type ChoreStatus } from "../../lib/settings/upkeep";
import { useBackupStatus, useScreenVisitCounts, type BackupStatus } from "../../hooks/useUpkeepReads";

const H2 = "font-display text-[20px] font-bold uppercase tracking-[0.03em] text-ink";
const DAY = 86_400_000;

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const ago = (ms: number, now: number) => {
  const days = Math.floor((now - ms) / DAY);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

function BackupCard({ status, now }: { status: BackupStatus; now: number }) {
  let body: ReactNode;
  let late = false;
  if (status.state === "loading") body = <p className="text-[13px] text-ink-3">Reading the backup log…</p>;
  else if (status.state === "missing") {
    late = true;
    body = <p className="text-[13px] text-ink-2">The backup log isn&apos;t there yet: run migration 130 in Supabase. Backups still run; they just can&apos;t report here until then.</p>;
  } else if (status.state === "none") {
    late = true;
    body = <p className="text-[13px] text-ink-2">No backup logged yet. The first one logs itself the next time the weekly task runs.</p>;
  } else {
    const at = Date.parse(status.last.ranAt);
    late = now - at > BACKUP_LATE_DAYS * DAY;
    const mb = status.last.sizeBytes != null ? `${(status.last.sizeBytes / 1_048_576).toFixed(1)} MB` : null;
    body = (
      <p className="text-[13px] leading-relaxed text-ink-2">
        Last backup <span className="font-semibold text-ink">{ago(at, now)}</span> ({fmtDate(at)}){mb ? `, ${mb}` : ""}
        {status.last.host ? ` on ${status.last.host}` : ""}. {status.count} logged in all.
        {late && <span className="font-semibold text-gold"> Over {BACKUP_LATE_DAYS} days: is the computer off on Mondays, or did a run fail?</span>}
      </p>
    );
  }
  return (
    <Card padding="lg" className={late ? "border-gold/50" : ""}>
      <h2 className={H2}>Weekly backup</h2>
      <div className="mt-2">{body}</div>
      <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
        A Windows task (&ldquo;DynastyZeus weekly backup&rdquo;) runs scripts/backup-supabase.ps1 every Monday at noon, or at the next log-on if the
        computer was off, and writes the whole public schema to Documents\DynastyZeus Backups. Supabase&apos;s own daily backups (7 days) sit on top.
        Restore: psql &quot;&lt;SUPABASE_DB_URL&gt;&quot; -f dz-&lt;date&gt;.sql into a fresh project.
      </p>
    </Card>
  );
}

const STATE_CHIP: Record<ChoreStatus["state"], { text: string; cls: string }> = {
  due: { text: "Due", cls: "bg-gold text-ground" },
  soon: { text: "Soon", cls: "border border-gold/60 text-gold" },
  later: { text: "Later", cls: "border border-line-strong text-ink-3" },
  waiting: { text: "When ready", cls: "border border-line-strong text-ink-3" },
  done: { text: "Done", cls: "border border-good/40 text-good" },
};

function ChoreRow({ s, now, onDone, onUndo }: { s: ChoreStatus; now: number; onDone: () => void; onUndo: () => void }) {
  const [open, setOpen] = useState(s.state === "due");
  const chip = STATE_CHIP[s.state];
  const w = s.chore.when;
  const when = s.state === "done"
    ? `Done ${fmtDay(Date.parse(s.doneAt!))}${s.nextAt ? ` · next ${fmtDay(s.nextAt)}` : ""}`
    : w.kind === "whenever" ? w.note
    : s.dueAt != null ? `${s.dueAt <= now ? "Was due" : "Due"} ${fmtDay(s.dueAt)}${w.kind === "yearly" ? " · every year" : ""}` : "";
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <span className={`mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${chip.cls}`}>{chip.text}</span>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="min-w-0 flex-1 text-left">
          <span className={`block text-[14px] font-semibold ${s.state === "done" ? "text-ink-3" : "text-ink"}`}>{s.chore.title}</span>
          <span className="block text-[12px] text-ink-3">{when}</span>
        </button>
        {s.state === "done"
          ? <Button variant="ghost" size="sm" className="shrink-0" onClick={onUndo}>Undo</Button>
          : <Button variant="secondary" size="sm" className="shrink-0" onClick={onDone} aria-label={`Done: ${s.chore.title}`}>Done</Button>}
      </div>
      {open && (
        <div className="ml-0 mt-2 rounded-[9px] border border-line bg-ground px-3 py-2 sm:ml-[68px]">
          <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-ink-2">
            {s.chore.steps.map((step, i) => <li key={i} className="break-words">{step}</li>)}
          </ol>
          <p className="mt-1.5 text-[12px] text-ink-3">Written up in {s.chore.source}.</p>
        </div>
      )}
    </li>
  );
}

function Chores({ now }: { now: number }) {
  const { settings, updateSettings } = useAppSettingsContext();
  const list = useMemo(() => upkeepList(settings.upkeepDone, now), [settings.upkeepDone, now]);
  const mark = (key: string, on: boolean) => updateSettings((prev) => {
    const upkeepDone = { ...prev.upkeepDone };
    if (on) upkeepDone[key] = new Date().toISOString();
    else delete upkeepDone[key];
    return { ...prev, upkeepDone };
  });
  return (
    <Card padding="lg">
      <h2 className={H2}>Chores through the year</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
        What the app needs from you, soonest first. A yearly chore marked done comes back next year; tap one for the steps.
      </p>
      <ul className="mt-2 divide-y divide-line">
        {list.map((s) => <ChoreRow key={s.key} s={s} now={now} onDone={() => mark(s.key, true)} onUndo={() => mark(s.key, false)} />)}
      </ul>
    </Card>
  );
}

/** "players/model-market" → "Players → Model market". */
function screenName(key: string): string {
  return key.split("/").map((part) => {
    const words = part.replace(/-/g, " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
  }).join(" → ");
}

function ScreenUse({ uid, now }: { uid: string | null; now: number }) {
  const rows = useScreenVisitCounts(uid);
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => (rows ?? []).slice().sort((a, b) => a.visits - b.visits || Date.parse(a.lastOpenedAt) - Date.parse(b.lastOpenedAt)), [rows]);
  if (!rows || rows.length === 0) return null;
  const shown = all ? sorted : sorted.slice(0, 12);
  return (
    <Card padding="lg">
      <h2 className={H2}>Screens used least</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
        Counted since the new look (a screen counts once a visit when it stays open a second). A screen near the top is a candidate to fold away.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-[13px] tabular-nums">
          <thead>
            <tr className="text-left text-[12px] text-ink-3">
              <th className="py-1 pr-3 font-medium">Screen</th>
              <th className="px-2 py-1 text-right font-medium">Visits</th>
              <th className="px-2 py-1 text-right font-medium">Opens</th>
              <th className="py-1 pl-2 text-right font-medium">Last opened</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.screen} className="border-t border-line">
                <td className="py-1.5 pr-3 text-ink-2">{screenName(r.screen)}</td>
                <td className="px-2 py-1.5 text-right text-ink">{r.visits}</td>
                <td className="px-2 py-1.5 text-right text-ink-3">{r.opens}</td>
                <td className="py-1.5 pl-2 text-right text-ink-3">{ago(Date.parse(r.lastOpenedAt), now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > 12 && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-2 text-[13px] text-ink-3 hover:text-white">
          {all ? "Show fewer" : `Show all ${sorted.length}`}
        </button>
      )}
    </Card>
  );
}

export default function UpkeepPanel({ uid }: { uid: string | null }) {
  // Read once when the tab opens: chores move by the day.
  const [now] = useState(() => Date.now());
  const backup = useBackupStatus(uid);
  return (
    <div className="space-y-4">
      <BackupCard status={backup} now={now} />
      <Chores now={now} />
      <ScreenUse uid={uid} now={now} />
    </div>
  );
}
