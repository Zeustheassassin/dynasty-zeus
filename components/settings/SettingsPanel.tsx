"use client";
// Settings & Upkeep → Settings (site revamp R17): the choices saved to the account (lib/settings/appSettings.ts)
// and the grade cutlines, shown read-only.
import { useMemo } from "react";
import { Card } from "../ui/Card";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import {
  PHONE_SLOT_CHOICES, TODO_KIND_CHOICES, DEFAULT_PHONE_SLOTS, losersBracketCounts, withLosersBracketLeague, type PhoneSlot,
} from "../../lib/settings/appSettings";
import { getSleeperLeagueOrder } from "../../lib/helpers/leagueOrder";
import type { SleeperLeague } from "../../lib/types";
import {
  TANK_SWAP_MIN_GAIN_OPTIONS, TODO_SECTION_LABEL, TODO_SECTION_OF, TODO_SECTIONS, type ActionKind, type TodoSection,
} from "../../lib/helpers/actionQueue";
import { SECTIONS } from "../../lib/siteNav";
import { GRADE_MODEL, type GradeCuts } from "../../lib/helpers/owners/grades";
import type { ArchivedLeaguesView } from "../../hooks/useArchivedLeagues";
import Button from "../ui/Button";

const H2 = "font-display text-[20px] font-bold uppercase tracking-[0.03em] text-ink";
const SUB = "mt-1 text-[13px] leading-relaxed text-ink-3";
const SELECT = "h-11 rounded-[9px] border border-line-strong bg-ground px-2 text-[14px] text-ink focus:border-ink-3 focus:outline-none sm:h-9";

const SLOT_LABEL = (s: PhoneSlot): string => (s === "season" ? "This season's screen" : SECTIONS[s].label);

function SaveLine() {
  const { saveState } = useAppSettingsContext();
  if (saveState === "account") return <p className="text-[13px] text-ink-3">Saved to your account: the same on the computer and the phone.</p>;
  if (saveState === "loading") return <p className="text-[13px] text-ink-3">Reading your settings…</p>;
  return (
    <p role="status" className="rounded-[14px] border border-gold/50 bg-card px-4 py-3 text-[13px] text-ink-2">
      <span className="font-semibold text-gold">Kept on this device only.</span> Run migration 130 in Supabase and these are saved to your account,
      so the phone gets them too. Everything here still works on this device.
    </p>
  );
}

function TodoKinds() {
  const { settings, updateSettings } = useAppSettingsContext();
  const off = new Set(settings.todoKindsOff);
  const groups = useMemo(() => {
    const out: { section: TodoSection; kinds: typeof TODO_KIND_CHOICES[number][] }[] = [];
    for (const section of TODO_SECTIONS) {
      const kinds = TODO_KIND_CHOICES.filter((c) => TODO_SECTION_OF[c.kind] === section);
      if (kinds.length) out.push({ section, kinds });
    }
    return out;
  }, []);
  const toggle = (kind: ActionKind) => updateSettings((prev) => ({
    ...prev,
    todoKindsOff: prev.todoKindsOff.includes(kind) ? prev.todoKindsOff.filter((k) => k !== kind) : [...prev.todoKindsOff, kind],
  }));
  return (
    <Card padding="lg">
      <h2 className={H2}>To-Do: what it lists</h2>
      <p className={SUB}>
        A kind switched off is gone everywhere the list shows: To-Do, Home&apos;s Needs doing, the counts, and the sidebar&apos;s dot. Switch it back on
        and its items come back as they are.
      </p>
      <div className="mt-4 grid gap-x-8 gap-y-5 md:grid-cols-2">
        {groups.map(({ section, kinds }) => (
          <fieldset key={section}>
            <legend className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">{TODO_SECTION_LABEL[section]}</legend>
            <ul className="mt-1.5 space-y-1">
              {kinds.map((c) => {
                const on = !off.has(c.kind);
                return (
                  <li key={c.kind}>
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[9px] px-2 py-1.5 hover:bg-raised sm:min-h-0">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggle(c.kind)}
                        className="mt-0.5 size-4 shrink-0 accent-[var(--color-gold)]"
                      />
                      <span className="min-w-0">
                        <span className={`block text-[14px] ${on ? "text-ink" : "text-ink-3 line-through"}`}>{c.label}</span>
                        <span className="block text-[12px] leading-snug text-ink-3">{c.what}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>
    </Card>
  );
}

/** The leagues whose losers bracket counts (the user, 12/18): there a playoff lineup still matters outside the
 *  winners bracket, while the user can win the losers bracket. */
function LosersBracket({ leagues }: { leagues: readonly SleeperLeague[] }) {
  const { settings, updateSettings } = useAppSettingsContext();
  const ordered = useMemo(() => {
    const order = getSleeperLeagueOrder(leagues);
    return [...leagues].sort((a, b) => (order.get(a.league_id) ?? 0) - (order.get(b.league_id) ?? 0));
  }, [leagues]);
  const on = ordered.filter((league) => losersBracketCounts(settings, league)).length;
  return (
    <Card padding="lg">
      <h2 className={H2}>Playoffs: where the losers bracket counts</h2>
      <p className={SUB}>
        In the playoffs a lineup is only asked for in a week you have a winners bracket game (a title game or a placement game). On a bye, out of the
        playoffs, or with no game left, nothing is suggested. Tick a league here if the winner of its losers bracket gets something (an extra pick): there
        your lineup is still asked for while you can win that bracket.
      </p>
      {ordered.length === 0 ? (
        <p className="mt-3 text-[13px] text-ink-3">Your leagues show here once they load.</p>
      ) : (
        <>
          <p className="mt-3 text-[13px] text-ink-2">{on === 0 ? "None ticked: the losers bracket counts nowhere." : `Ticked: ${on} of ${ordered.length} leagues.`}</p>
          <ul className="mt-2 grid gap-x-8 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
            {ordered.map((league) => {
              const counts = losersBracketCounts(settings, league);
              return (
                <li key={league.league_id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[9px] px-2 py-1.5 hover:bg-raised sm:min-h-0">
                    <input
                      type="checkbox"
                      checked={counts}
                      onChange={() => updateSettings((prev) => withLosersBracketLeague(prev, league, !losersBracketCounts(prev, league)))}
                      className="size-4 shrink-0 accent-[var(--color-gold)]"
                    />
                    <span className={`min-w-0 truncate text-[14px] ${counts ? "text-ink" : "text-ink-2"}`}>{league.name}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

/** The leagues archived in Sleeper (the user, 12/19): left as far as the app goes, so out of the league list. Shown
 *  here so nothing is hidden without a place that says so. */
function ArchivedLeagues({ view }: { view: ArchivedLeaguesView }) {
  const { archived, checking, checkedAt, unread, recheck } = view;
  const checked = checkedAt == null ? null : new Date(checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <Card padding="lg">
      <h2 className={H2}>Leagues archived in Sleeper</h2>
      <p className={SUB}>
        A league you archive in Sleeper is treated here as one you have left. It is out of your league list, so out of every screen, count, alert and
        feed, and its odds and Sunday lineup alert stop. Nothing saved for it is deleted: un-archive it in Sleeper and it comes back as it was. A change
        made in Sleeper can take about half an hour to show here; Check Sleeper now reads it straight away.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" onClick={recheck} disabled={checking}>{checking ? "Checking Sleeper…" : "Check Sleeper now"}</Button>
        <p role="status" className="text-[13px] text-ink-3">
          {checking ? "Reading each league's member list." : checked ? `Last checked ${checked}.` : "Not checked yet."}
          {!checking && unread > 0 ? ` ${unread} league${unread === 1 ? "" : "s"} couldn't be read: what was saved for ${unread === 1 ? "it" : "them"} stands.` : ""}
        </p>
      </div>
      {archived.length === 0 ? (
        <p className="mt-3 text-[13px] text-ink-2">None archived: every league Sleeper lists for you is followed.</p>
      ) : (
        <>
          <p className="mt-3 text-[13px] text-ink-2">Archived and left out: {archived.length} league{archived.length === 1 ? "" : "s"}.</p>
          <ul className="mt-2 grid gap-x-8 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
            {archived.map((league) => (
              <li key={league.league_id} className="truncate px-2 py-1 text-[14px] text-ink-3">{league.name}</li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function TankingPoints() {
  const { settings, updateSettings } = useAppSettingsContext();
  const value = settings.tankSwapMinGain;
  const options: number[] = (TANK_SWAP_MIN_GAIN_OPTIONS as readonly number[]).includes(value)
    ? [...TANK_SWAP_MIN_GAIN_OPTIONS] : [...TANK_SWAP_MIN_GAIN_OPTIONS, value].sort((a, b) => a - b);
  return (
    <Card padding="lg">
      <h2 className={H2}>Tanking leagues</h2>
      <p className={SUB}>
        Where your team is tanking (its Direction), To-Do lists only a fill for an Out, bye or empty starter, and only when it gains at least this many
        points. &ldquo;8 vs 10 isn&apos;t worth my time.&rdquo;
      </p>
      <label className="mt-3 flex items-center gap-3 text-[14px] text-ink-2">
        A fill has to gain
        <select value={value} onChange={(e) => updateSettings((prev) => ({ ...prev, tankSwapMinGain: Number(e.target.value) }))} className={SELECT}>
          {options.map((n) => <option key={n} value={n}>{n} pts</option>)}
        </select>
        or more
      </label>
    </Card>
  );
}

function PhoneBar() {
  const { settings, updateSettings } = useAppSettingsContext();
  const [a, b] = settings.phoneSlots;
  const set = (i: 0 | 1, v: PhoneSlot) => updateSettings((prev) => {
    const next: [PhoneSlot, PhoneSlot] = [...prev.phoneSlots];
    next[i] = v;
    return { ...prev, phoneSlots: next };
  });
  const isDefault = a === DEFAULT_PHONE_SLOTS[0] && b === DEFAULT_PHONE_SLOTS[1];
  return (
    <Card padding="lg">
      <h2 className={H2}>Phone bar</h2>
      <p className={SUB}>
        Home, two you choose, Leagues, More. &ldquo;This season&apos;s screen&rdquo; is Gameday in season, Draft in draft season and Scouting the rest of
        the year. Everything else is under More.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[14px] text-ink-2">
        <span className="rounded-[9px] border border-line px-3 py-1.5 text-ink-3">Home</span>
        {([0, 1] as const).map((i) => (
          <select key={i} aria-label={`Phone bar slot ${i + 2}`} value={settings.phoneSlots[i]} onChange={(e) => set(i, e.target.value as PhoneSlot)} className={SELECT}>
            {PHONE_SLOT_CHOICES.filter((s) => s !== settings.phoneSlots[i === 0 ? 1 : 0]).map((s) => <option key={s} value={s}>{SLOT_LABEL(s)}</option>)}
          </select>
        ))}
        <span className="rounded-[9px] border border-line px-3 py-1.5 text-ink-3">Leagues</span>
        <span className="rounded-[9px] border border-line px-3 py-1.5 text-ink-3">More</span>
        {!isDefault && (
          <button
            type="button"
            onClick={() => updateSettings((prev) => ({ ...prev, phoneSlots: [...DEFAULT_PHONE_SLOTS] }))}
            className="text-[13px] text-ink-3 underline-offset-2 hover:text-white hover:underline"
          >
            Back to Trade + this season&apos;s screen
          </button>
        )}
      </div>
    </Card>
  );
}

const PART_LABEL: Record<string, string> = {
  trades: "Trades a year", waivers: "Waiver adds a year", lineups: "Lineups set", answers: "Offers answered", overall: "Overall (0–5 score)",
};
const fmtCut = (key: string, x: number): string => (key === "lineups" || key === "answers" ? `${Math.round(x * 100)}%` : key === "overall" ? x.toFixed(2) : (Math.round(x * 10) / 10).toString());

function CutTable({ title, cuts, who }: { title: string; cuts: Record<string, GradeCuts>; who: "owner" | "league" }) {
  const keys = ["trades", "waivers", "lineups", "answers", "overall"].filter((k) => cuts[k]);
  return (
    <div className="min-w-0">
      <h3 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">{title}</h3>
      <div className="mt-1.5 overflow-x-auto">
        <table className="w-full text-[13px] tabular-nums">
          <thead>
            <tr className="text-left text-[12px] text-ink-3">
              <th className="py-1 pr-3 font-medium">Part</th>
              <th className="px-2 py-1 font-medium">Weight</th>
              {(["a", "b", "c", "d"] as const).map((g) => <th key={g} className="px-2 py-1 text-right font-medium">{g.toUpperCase()} from</th>)}
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k} className="border-t border-line">
                <td className="py-1.5 pr-3 text-ink-2">{PART_LABEL[k] ?? k}{who === "league" && (k === "trades" || k === "waivers") ? ", a team" : ""}</td>
                <td className="px-2 py-1.5 text-ink-3">{k === "overall" ? "" : `${GRADE_MODEL.weights[k as keyof typeof GRADE_MODEL.weights] ?? 0}`}</td>
                {(["a", "b", "c", "d"] as const).map((g) => <td key={g} className="px-2 py-1.5 text-right text-ink">{fmtCut(k, cuts[k][g])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Cutlines() {
  return (
    <Card padding="lg">
      <h2 className={H2}>Grade cutlines</h2>
      <p className={SUB}>
        What each letter takes, for owners (every league you share with them) and for a league. Each part is scored 0–5 against its own lines, the
        parts are averaged by weight, and the average is cut by the Overall line. Fitted {GRADE_MODEL.fitted} from the leagues the app follows; they
        aren&apos;t set by hand here, so a letter means the same thing everywhere. Refits are on Upkeep (March and May 2027).
      </p>
      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        <CutTable title="Owners" cuts={GRADE_MODEL.owner as unknown as Record<string, GradeCuts>} who="owner" />
        <CutTable title="Leagues" cuts={GRADE_MODEL.league as unknown as Record<string, GradeCuts>} who="league" />
      </div>
    </Card>
  );
}

export default function SettingsPanel({ leagues = [], leagueArchive }: { leagues?: readonly SleeperLeague[]; leagueArchive?: ArchivedLeaguesView }) {
  return (
    <div className="space-y-4">
      <SaveLine />
      <TodoKinds />
      <LosersBracket leagues={leagues} />
      {leagueArchive && <ArchivedLeagues view={leagueArchive} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <TankingPoints />
        <PhoneBar />
      </div>
      <Cutlines />
    </div>
  );
}
