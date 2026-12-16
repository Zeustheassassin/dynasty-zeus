"use client";
// Scouting → College status: the public declaration lists (lib/scouting/declarationLists.ts). Which lists were
// read and when; the matches that aren't sure (This is him / Not him), a status the lists disagree with (Take the
// lists' / Keep mine), the lists disagreeing with each other (Declared / Returning by hand); and who declared or
// took an all-star invite but is on none of his lists (Add, Add all, Don't add: never added by itself).

import { useState } from "react";
import { useConfirm } from "../../../lib/ConfirmContext";
import { buttonClass } from "../../ui/Button";
import { POS_COLOR } from "../../../lib/uiTheme";
import { BLURB, CARD, CARD_PART, NOTICE_WARN, TITLE } from "../shared/look";
import {
  LIST_SOURCE_LABEL, currentStatus, statusLine,
  type CollegeStatusKind, type StatusProspect,
} from "../../../lib/scouting/collegeStatus";
import { LIST_URL, listPlayerText, type ListCandidate, type ListPlayer } from "../../../lib/scouting/declarationLists";
import type { CollegeStatusState } from "./useCollegeStatus";

function ago(iso: string | null, now: number): string | null {
  if (!iso) return null;
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(m)) return null;
  if (m < 60) return m < 1 ? "just now" : `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function candidateWhy(c: ListCandidate): string {
  const name = c.why === "same_name" ? "same name" : c.why === "spelling" ? "a letter or two apart" : "another first name";
  return [name, c.sameSchool ? "his school" : "not his school", c.samePosition ? null : `listed at ${c.player.position}`].filter(Boolean).join(" · ");
}

function Source({ pl }: { pl: ListPlayer }) {
  if (!pl.link) return null;
  return <a href={pl.link} target="_blank" rel="noopener noreferrer" className="text-ink-3 underline-offset-2 hover:text-ink hover:underline">source</a>;
}

export default function DeclarationListsPanel({ s, name, onSkip, skipOff, today }: {
  s: CollegeStatusState;
  /** His name as a button that opens his page. */
  name: (p: StatusProspect) => React.ReactNode;
  /** Don't add this list player (kept as a Due now mark); resolves to an error message or null. */
  onSkip?: (pl: ListPlayer) => Promise<string | null>;
  /** The Due now marks didn't load: Don't add can't be kept. */
  skipOff?: boolean;
  today: string;
}) {
  const confirm = useConfirm();
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { listPlan: plan, lists, cycle } = s;
  const off = busy != null || s.saveState === "missing";
  const small = buttonClass("secondary", "sm");
  const ghost = buttonClass("ghost", "sm");
  const li = "flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-2.5 text-[13px]";

  const act = async (id: string, f: () => Promise<boolean>) => {
    setBusy(id);
    setNote(null);
    const ok = await f();
    setBusy(null);
    if (!ok) setNote("Couldn't save. Try again.");
  };
  async function add(list: readonly ListPlayer[]) {
    if (list.length > 1 && !(await confirm({
      title: `Add ${list.length} players to your lists?`,
      body: `Each is added in his position (QB / RB / WR / TE) to the ${cycle} class with his school, and his Declared status or all-star invite fills in from the lists. Nothing else about him is set.`,
      confirmLabel: `Add ${list.length}`,
    }))) return;
    setBusy(list.length === 1 ? list[0].key : "add-all");
    setNote(null);
    const failed = await s.addPlayers(list);
    setBusy(null);
    setNote(failed ? `${failed} didn't save. Try again.` : `${list.length} added to your ${cycle} class.`);
  }
  async function skip(pl: ListPlayer) {
    if (!onSkip) return;
    setBusy(pl.key);
    const err = await onSkip(pl);
    setBusy(null);
    setNote(err);
  }
  const setKind = (p: StatusProspect, kind: CollegeStatusKind, on: string | null) => act(p.id, () => s.setStatus(p.id, kind, on));

  const picks = plan?.rows.filter((r) => r.state === "pick") ?? [];
  const differs = plan?.rows.filter((r) => r.state === "differs") ?? [];
  const conflicts = plan?.rows.filter((r) => r.state === "conflict") ?? [];
  const fresh = plan?.newPlayers ?? [];

  return (
    <>
      <section aria-labelledby="decl-lists-title" className={CARD}>
        <div className="px-4 py-3.5">
          <h3 id="decl-lists-title" className={TITLE}>
            Declaration lists
            {plan && <span className="ml-1 text-[13px] font-normal text-ink-3">{plan.counts.filled} of yours on them</span>}
          </h3>
          <p className={`mt-1 max-w-4xl ${BLURB}`}>
            Declared, Returning and senior all-star invites from PFN&apos;s and Draftanomics&apos; trackers and the all-star games&apos; own
            rosters (Senior Bowl, Shrine Bowl, Hula Bowl, American Bowl, HBCU Legacy Bowl), read a few times a day. A game&apos;s roster is
            read only once its page says {cycle}, so last year&apos;s still up on a site is never taken for this year&apos;s. Someone whose
            name, position and school match one of yours is filled in by himself; a status you set by hand, or a portal transfer,
            is never changed. A senior whose eligibility ends with this draft counts as in it without any of this.
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-ink-3">
            {(lists?.sources ?? []).map((r) => (
              <li key={r.source}>
                <a href={r.url || LIST_URL[r.source]} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-ink hover:underline">{LIST_SOURCE_LABEL[r.source]}</a>
                {!r.ok ? <span className="text-gold">: not read ({r.error})</span>
                  : r.pending ? `: ${r.pending}${ago(r.readAt, now) ? `, read ${ago(r.readAt, now)}` : ""}`
                  : `: ${r.rows} QB / RB / WR / TE${r.players != null ? ` of ${r.players}` : ""}${ago(r.readAt, now) ? `, read ${ago(r.readAt, now)}` : ""}`}
              </li>
            ))}
            {!lists && <li>{s.listsReading ? "Reading the declaration lists…" : s.saveState === "missing" ? "Not read until migration 140 is applied" : "Not read yet"}</li>}
          </ul>
        </div>
        {(s.listsError || note) && (
          <div className={`${CARD_PART} space-y-2`}>
            {s.listsError && <p className={NOTICE_WARN}>{s.listsError}</p>}
            {note && <p role="status" className="text-ink-2">{note}</p>}
          </div>
        )}
      </section>

      {fresh.length > 0 && (
        <section aria-labelledby="decl-new-title" className={CARD}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5">
            <h3 id="decl-new-title" className={TITLE}>Declared or invited, not on your lists <span className="ml-1 text-[13px] font-normal text-ink-3">{fresh.length}</span></h3>
            {fresh.length > 1 && (
              <button type="button" disabled={off} onClick={() => { void add(fresh); }} className={`ml-auto ${buttonClass("primary", "sm")}`}>
                {busy === "add-all" ? "Adding…" : `Add all ${fresh.length}`}
              </button>
            )}
            <p className={`basis-full ${BLURB}`}>
              In the {cycle} draft and on none of your lists (no one of yours shares the name or a near one). Add puts him in his position
              in the {cycle} class; Don&apos;t add keeps him off this list for good.
            </p>
          </div>
          <ul>
            {fresh.map((pl) => (
              <li key={pl.key} className={li}>
                <span className={POS_COLOR[pl.position] ?? "text-ink-3"}>{pl.position}</span>
                <span className="text-ink-2">{listPlayerText(pl)}</span>
                <Source pl={pl} />
                <span className="ml-auto flex gap-2">
                  <button type="button" disabled={off} className={small} onClick={() => { void add([pl]); }}>{busy === pl.key ? "Adding…" : "Add"}</button>
                  {onSkip && (
                    <button type="button" disabled={off || skipOff} className={ghost} onClick={() => { void skip(pl); }}
                      title={skipOff ? "Due now's marks didn't load (migration 106), so this can't be kept" : "Keep him off this list for good"}>Don&apos;t add</button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(picks.length + differs.length + conflicts.length) > 0 && (
        <section aria-labelledby="decl-picks-title" className={CARD}>
          <div className="px-4 py-3.5">
            <h3 id="decl-picks-title" className={TITLE}>From the declaration lists, not sure <span className="ml-1 text-[13px] font-normal text-ink-3">{picks.length + differs.length + conflicts.length}</span></h3>
            <p className={`mt-1 ${BLURB}`}>This is him saves what the lists say and keeps it in step with them; Not him never offers that entry for him again.</p>
          </div>
          <ul>
            {picks.map((r) => (
              <li key={r.prospect.id} className="border-t border-line px-4 py-2.5">
                {name(r.prospect)}
                <ul className="mt-1.5 space-y-1.5">
                  {r.candidates.map((c) => (
                    <li key={c.player.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="text-ink-2">{listPlayerText(c.player)}</span>
                      <span className="text-ink-3">{candidateWhy(c)}</span>
                      <Source pl={c.player} />
                      <span className="ml-auto flex gap-2">
                        <button type="button" disabled={off} className={small} onClick={() => act(r.prospect.id, () => s.pickList(r.prospect.id, c.player))}>This is him</button>
                        <button type="button" disabled={off} className={ghost} onClick={() => act(r.prospect.id, () => s.notHim(r.prospect.id, c.player.key))}>Not him</button>
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {differs.map((r) => {
              const mine = currentStatus(r.prospect, cycle);
              return (
                <li key={r.prospect.id} className={li}>
                  {name(r.prospect)}
                  <span className="basis-full text-ink-2">You have: {mine ? statusLine(mine) : "nothing"}. The lists: {r.player ? listPlayerText(r.player) : "nothing"}.</span>
                  {r.player && <Source pl={r.player} />}
                  <span className="ml-auto flex gap-2">
                    <button type="button" disabled={off} className={small} onClick={() => act(r.prospect.id, () => s.takeList(r.prospect.id, r.player!))}>Take the lists&apos;</button>
                    <button type="button" disabled={off} className={ghost} title="Keep your status and stop showing this for him"
                      onClick={() => act(r.prospect.id, () => s.keepMineList(r.prospect.id, r.player!))}>Keep mine</button>
                  </span>
                </li>
              );
            })}
            {conflicts.map((r) => (
              <li key={r.prospect.id} className={li}>
                {name(r.prospect)}
                <span className="basis-full text-ink-2">{r.player ? listPlayerText(r.player) : ""}</span>
                {r.player && <Source pl={r.player} />}
                <span className="ml-auto flex gap-2">
                  <button type="button" disabled={off} className={small} onClick={() => setKind(r.prospect, "declared", today)}>Declared</button>
                  <button type="button" disabled={off} className={small} onClick={() => setKind(r.prospect, "returning", today)}>Returning</button>
                  <button type="button" disabled={off} className={ghost} title="None of these entries is him" onClick={() => act(r.prospect.id, () => s.notHim(r.prospect.id, r.player!.key))}>Not him</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
