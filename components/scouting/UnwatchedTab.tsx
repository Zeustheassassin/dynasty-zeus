"use client";
// Scouting → Unwatched: every logged game with no charted plays yet, by
// prospect (lib/scouting/unwatchedGames.ts). Clicking a game opens his board on
// Chart Game with that game picked. Each game's Tape field records where its
// tape is (scouting_games.tape_source, migration 101). A search box finds a
// prospect by name; a game can be added for any prospect (his card's + Game, or
// a search match with nothing unwatched) and an unwatched game deleted
// (2026-12-04).

import { useId, useMemo, useState } from "react";
import ClassPicker from "./shared/ClassPicker";
import { GAME_TYPES } from "./shared/chartingConstants";
import { BASE_YEAR, FILM_YEARS } from "../../lib/helpers/season";
import { useConfirm } from "../../lib/ConfirmContext";
import type { Prospect, ScoutingGame } from "../../lib/types";
import { POS_COLOR } from "../../lib/uiTheme";
import {
  TAPE_SOURCE_MAX,
  countUnwatched,
  gameKey,
  matchesNameSearch,
  normalizeTapeSource,
  tapeLink,
  unwatchedDynasty,
  type UnwatchedGroup,
} from "../../lib/scouting/unwatchedGames";

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;

const GAME_TYPE_LABEL: Record<string, string> = { bowl: "Bowl", playoff: "Playoff" };
/** Search matches with no unwatched game, listed under the list to add a game for. */
const OTHER_MATCHES_MAX = 8;

export interface NewGameForm { year: number; opponent: string; type: string }

interface Props {
  /** Prospects with an unwatched game, already grouped and sorted (ScoutingHub). */
  groups: UnwatchedGroup<Prospect>[];
  /** Every class on the board, for the Class filter. */
  years: number[];
  loading: boolean;
  /** The per-game play counts didn't load: nothing can be called unwatched. */
  failed: boolean;
  draftYearFilter: number | null;
  setDraftYearFilter: (y: number | null) => void;
  onOpenGame: (prospect: Prospect, gameId: string) => void;
  /** Where a game's tape is: saved this session, else as loaded. */
  tapeSourceOf: (game: ScoutingGame) => string | null;
  /** Sources already used, for the Tape field's suggestions. */
  tapeSuggestions: string[];
  /** Saves a game's tape source (null clears it); resolves to an error message, or null. */
  onSaveTapeSource: (gameId: string, source: string | null) => Promise<string | null>;
  /** Every prospect, so a search can find one with nothing unwatched to add a game for. */
  prospects: Prospect[];
  /** Logs a game for him; resolves to an error message, or null. */
  onAddGame: (prospectId: string, form: NewGameForm) => Promise<string | null>;
  /** The warning when he already has a game with that season and opponent, else null. */
  alreadyLogged: (prospectId: string, year: number, opponent: string) => string | null;
  /** Deletes a game that still has no plays; resolves to an error message, or null. */
  onDeleteGame: (gameId: string) => Promise<string | null>;
}

function loggedOn(createdAt: string): string {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

const smallButton =
  "rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50";

const chip = (on: boolean) =>
  `px-3 py-1 rounded text-xs font-medium transition ${on ? "bg-selected text-white" : "text-ink-3 hover:bg-raised hover:text-white"}`;

export default function UnwatchedTab({
  groups, years, loading, failed, draftYearFilter, setDraftYearFilter, onOpenGame,
  tapeSourceOf, tapeSuggestions, onSaveTapeSource, prospects, onAddGame, alreadyLogged, onDeleteGame,
}: Props) {
  const [position, setPosition] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // The prospect whose Add game form is open (one at a time).
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const listId = useId();
  const searching = search.trim() !== "";

  const inClass = useMemo(
    () => groups.filter((g) =>
      (draftYearFilter == null || g.prospect.draft_class_year === draftYearFilter) && matchesNameSearch(g.prospect.name, search)),
    [groups, draftYearFilter, search],
  );
  const shown = position == null ? inClass : inClass.filter((g) => g.prospect.position === position);
  const gamesShown = countUnwatched(shown);
  const byPosition = (pos: string) => countUnwatched(inClass.filter((g) => g.prospect.position === pos));
  // While searching: matching prospects with nothing unwatched, to add a game for.
  const otherMatches = useMemo(() => {
    if (!searching) return [];
    const listed = new Set(groups.map((g) => g.prospect.id));
    return prospects
      .filter((p) => !listed.has(p.id)
        && (POSITIONS as readonly string[]).includes(p.position)
        && (position == null || p.position === position)
        && (draftYearFilter == null || p.draft_class_year === draftYearFilter)
        && matchesNameSearch(p.name, search))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [searching, groups, prospects, position, draftYearFilter, search]);

  return (
    <div className="space-y-3 max-w-4xl mx-auto">
      <p className="text-xs text-slate-400">
        Games you&apos;ve logged that have no charted plays yet. A logged game counts in a prospect&apos;s games
        (the G on his row) as soon as it&apos;s added, so these are the ones that make that number run ahead of what
        you&apos;ve charted. Click a game to open it on Chart Game. Note where each one&apos;s tape is in its Tape box
        (e.g. Dynasty Nerds, or paste a link); it saves when you leave the box or press Enter. Prospects with no
        Dynasty Score yet come first, then the Big Board&apos;s Dynasty Score, highest first. + Game logs another
        game for him and ✕ deletes an unwatched one; search finds anyone, including prospects with nothing
        unwatched.
      </p>
      <datalist id={listId}>
        {tapeSuggestions.map((s) => <option key={s} value={s} />)}
      </datalist>

      <ClassPicker years={years} value={draftYearFilter} onChange={setDraftYearFilter} />

      <label className="flex items-center gap-2">
        <span className="text-sm text-slate-400">Search:</span>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") setSearch(""); }}
          placeholder="Prospect name"
          aria-label="Search prospects by name"
          className="w-64 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-slate-400">Pos:</span>
        <button onClick={() => setPosition(null)} aria-pressed={position == null} className={chip(position == null)}>
          All {countUnwatched(inClass)}
        </button>
        {POSITIONS.map((pos) => (
          <button key={pos} onClick={() => setPosition(pos)} aria-pressed={position === pos} className={chip(position === pos)}>
            {pos} {byPosition(pos)}
          </button>
        ))}
      </div>

      {failed ? (
        <div className="rounded border border-red-800 bg-red-900/30 px-3 py-2 text-xs text-red-300">
          Couldn&apos;t load the play counts per game, so unwatched games can&apos;t be told apart. Reload the page to try again.
        </div>
      ) : loading && groups.length === 0 ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-slate-500">
          {searching
            ? <>No unwatched games for a prospect matching &ldquo;{search.trim()}&rdquo;{draftYearFilter != null ? ` in the ${draftYearFilter} class` : ""}{position ? ` among ${position}s` : ""}.</>
            : <>Every logged game{draftYearFilter != null ? ` in the ${draftYearFilter} class` : ""}{position ? ` for ${position}s` : ""} has charted plays.</>}
        </p>
      ) : (
        <>
          <p className="text-xs text-slate-500" aria-live="polite">
            {gamesShown} {gamesShown === 1 ? "game" : "games"} across {shown.length} {shown.length === 1 ? "prospect" : "prospects"}
          </p>
          <ul className="space-y-2">
            {shown.map(({ prospect: p, games, logged }) => {
              const dynasty = unwatchedDynasty(p);
              return (
              <li key={p.id} className="rounded border border-slate-800 bg-slate-900/40 px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-white">{p.name}</span>
                  <span className={`text-xs font-semibold ${POS_COLOR[p.position] ?? "text-slate-400"}`}>{p.position}</span>
                  <span className="text-xs text-slate-400">{p.school} · {p.draft_class_year}</span>
                  {dynasty == null ? (
                    <span className="text-xs font-semibold text-amber-400" title="No Dynasty Score on the Big Board yet (no AE Score), so he's listed first">
                      No Dynasty Score
                    </span>
                  ) : (
                    <span className="text-xs text-teal-500" title="Dynasty Score, as the Big Board last saved it">
                      Dynasty <span className="font-semibold">{`${dynasty >= 0 ? "+" : ""}${dynasty.toFixed(2)}`}</span>
                    </span>
                  )}
                  <span className="ml-auto text-xs text-slate-400" title="Games with charted plays, of every game logged for him">
                    Charted <span className="font-semibold text-slate-200">{logged - games.length}</span> of {logged} games
                  </span>
                  <AddGameToggle open={addingFor === p.id} name={p.name} onToggle={() => setAddingFor(addingFor === p.id ? null : p.id)} />
                </div>
                <ul className="mt-1.5 space-y-1.5">
                  {games.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <GameButton game={g} onClick={() => onOpenGame(p, g.id)} />
                      <TapeField game={g} value={tapeSourceOf(g)} listId={listId} onSave={onSaveTapeSource} />
                      <DeleteGameButton game={g} onDelete={onDeleteGame} />
                    </li>
                  ))}
                </ul>
                {addingFor === p.id && (
                  <AddGameForm prospectId={p.id} name={p.name} onAdd={onAddGame} alreadyLogged={alreadyLogged} onClose={() => setAddingFor(null)} />
                )}
              </li>
              );
            })}
          </ul>
        </>
      )}

      {searching && otherMatches.length > 0 && (
        <section aria-label="Other prospects matching the search" className="space-y-2">
          <p className="text-xs text-slate-500">
            Also matching, with no unwatched games{otherMatches.length > OTHER_MATCHES_MAX ? ` (first ${OTHER_MATCHES_MAX} of ${otherMatches.length}; keep typing)` : ""}. Add a game to put him on the list.
          </p>
          <ul className="space-y-2">
            {otherMatches.slice(0, OTHER_MATCHES_MAX).map((p) => (
              <li key={p.id} className="rounded border border-slate-800 bg-slate-900/20 px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-slate-200">{p.name}</span>
                  <span className={`text-xs font-semibold ${POS_COLOR[p.position] ?? "text-slate-400"}`}>{p.position}</span>
                  <span className="text-xs text-slate-400">{p.school} · {p.draft_class_year}</span>
                  <span className="ml-auto text-xs text-slate-500">Nothing unwatched</span>
                  <AddGameToggle open={addingFor === p.id} name={p.name} onToggle={() => setAddingFor(addingFor === p.id ? null : p.id)} />
                </div>
                {addingFor === p.id && (
                  <AddGameForm prospectId={p.id} name={p.name} onAdd={onAddGame} alreadyLogged={alreadyLogged} onClose={() => setAddingFor(null)} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function AddGameToggle({ open, name, onToggle }: { open: boolean; name: string; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`Add a game for ${name}`} className={smallButton}>
      + Game
    </button>
  );
}

/** Logs a game for him: season, opponent, type, as on his board's Games list.
 *  A game he already has (same season and opponent) is flagged first: the
 *  first Add shows the warning, and only Add anyway saves it. */
function AddGameForm({ prospectId, name, onAdd, alreadyLogged, onClose }: {
  prospectId: string;
  name: string;
  onAdd: (prospectId: string, form: NewGameForm) => Promise<string | null>;
  alreadyLogged: (prospectId: string, year: number, opponent: string) => string | null;
  onClose: () => void;
}) {
  const [form, setForm] = useState<NewGameForm>({ year: BASE_YEAR, opponent: "", type: "regular" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  // The season + opponent the warning was shown for; changing either clears it.
  const [warnedKey, setWarnedKey] = useState<string | null>(null);
  const field = "rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none";
  const key = gameKey(form.year, form.opponent);
  const warning = warnedKey === key ? alreadyLogged(prospectId, form.year, form.opponent) : null;

  async function submit() {
    if (saving || !form.opponent.trim()) return;
    if (warnedKey !== key && alreadyLogged(prospectId, form.year, form.opponent)) { setWarnedKey(key); return; }
    setSaving(true);
    setError(null);
    const err = await onAdd(prospectId, form);
    setSaving(false);
    if (err) { setError(err); return; }
    setAdded(`${form.year} ${form.opponent.trim()}`);
    setWarnedKey(null);
    setForm((f) => ({ ...f, opponent: "" }));
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
      aria-label={`Add a game for ${name}`}
      className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2"
    >
      <select aria-label="Season" value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: Number(e.target.value) }))} className={field}>
        {FILM_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      <input
        aria-label="Opponent"
        placeholder="Opponent"
        value={form.opponent}
        onChange={(e) => { setForm((f) => ({ ...f, opponent: e.target.value })); setAdded(null); }}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
        autoFocus
        className={`${field} w-48`}
      />
      <select aria-label="Game type" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} className={`${field} capitalize`}>
        {GAME_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
      <button
        type="submit"
        disabled={saving || !form.opponent.trim()}
        className={`rounded px-2 py-0.5 text-xs font-semibold transition disabled:opacity-50 ${warning ? "bg-amber-700 text-white hover:bg-amber-600" : "bg-gold text-ground hover:bg-amber-300"}`}
      >
        {saving ? "Adding…" : warning ? "Add anyway" : "Add game"}
      </button>
      <button type="button" onClick={onClose} aria-label="Close add game" className={smallButton}>✕</button>
      <span aria-live="polite" className="text-[12px]">
        {error && <span className="text-red-400">{error}</span>}
        {!error && added && <span className="text-emerald-400">Added {added}</span>}
      </span>
      {warning && <p role="alert" className="basis-full text-[12px] text-amber-300">{warning}</p>}
    </form>
  );
}

/** Deletes an unwatched game, after a confirm. The hub re-checks it has no plays first. */
function DeleteGameButton({ game, onDelete }: { game: ScoutingGame; onDelete: (gameId: string) => Promise<string | null> }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = `${game.season_year} ${game.opponent || "Unknown opponent"}`;

  async function remove() {
    const ok = await confirm({
      title: `Delete "${label}"?`,
      body: "It has no charted plays. Its tape note goes with it. This cannot be undone.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    const err = await onDelete(game.id);
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <span className="flex items-center gap-1.5 text-xs">
      <button
        type="button"
        onClick={() => { void remove(); }}
        disabled={busy}
        title="Delete this game"
        aria-label={`Delete game ${label}`}
        className="rounded px-1.5 py-0.5 text-slate-500 transition hover:bg-red-950/40 hover:text-red-400 disabled:opacity-50"
      >
        {busy ? "…" : "✕"}
      </button>
      {error && <span role="alert" className="text-[12px] text-red-400">{error}</span>}
    </span>
  );
}

function GameButton({ game, onClick }: { game: ScoutingGame; onClick: () => void }) {
  const type = GAME_TYPE_LABEL[game.game_type];
  const logged = loggedOn(game.created_at);
  return (
    <button
      onClick={onClick}
      title="Open his board on Chart Game, with this game picked"
      className="group flex items-baseline gap-1.5 rounded border border-amber-800/60 bg-amber-950/20 px-2 py-1 text-xs text-amber-200 transition hover:border-amber-500 hover:text-white"
    >
      <span className="text-amber-400/80">{game.season_year}</span>
      <span className="font-medium">{game.opponent || "Unknown opponent"}</span>
      {type && <span className="text-[12px] text-amber-400/80">{type}</span>}
      {logged && <span className="text-[12px] text-slate-500">logged {logged}</span>}
      <span className="ml-1 rounded bg-gold px-1.5 text-[12px] font-semibold text-ground group-hover:bg-amber-300">Chart →</span>
    </button>
  );
}

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

/** Where the game's tape is. Saves on leaving the box or Enter; Escape puts back what's saved. */
function TapeField({ game, value, listId, onSave }: {
  game: ScoutingGame;
  value: string | null;
  listId: string;
  onSave: (gameId: string, source: string | null) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState(value ?? "");
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const link = tapeLink(value);

  async function commit() {
    const next = normalizeTapeSource(draft);
    if (next === normalizeTapeSource(value)) { setDraft(value ?? ""); return; }
    setState({ kind: "saving" });
    const error = await onSave(game.id, next);
    if (error) { setState({ kind: "error", message: error }); return; }
    setDraft(next ?? "");
    setState({ kind: "saved" });
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <label className="flex items-center gap-1.5">
        <span className="text-slate-500">Tape</span>
        <input
          value={draft}
          onChange={(e) => { setDraft(e.target.value); if (state.kind !== "saving") setState({ kind: "idle" }); }}
          onBlur={() => { void commit(); }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") { setDraft(value ?? ""); setState({ kind: "idle" }); }
          }}
          list={listId}
          maxLength={TAPE_SOURCE_MAX}
          placeholder="Where's the tape?"
          aria-label={`Where the tape is: ${game.season_year} ${game.opponent}`}
          className="w-48 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
        />
      </label>
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:text-blue-300">
          Open ↗
        </a>
      )}
      <span aria-live="polite" className="text-[12px]">
        {state.kind === "saving" && <span className="text-slate-400">Saving…</span>}
        {state.kind === "saved" && <span className="text-emerald-400">Saved</span>}
        {state.kind === "error" && <span className="text-red-400">{state.message}</span>}
      </span>
    </div>
  );
}
