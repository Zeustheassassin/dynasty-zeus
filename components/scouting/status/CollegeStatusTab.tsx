"use client";
// Scouting → College status (migration 140, lib/scouting/collegeStatus.ts): who declared, who is returning and
// who transferred. Transfers the portal list is sure of fill themselves each time Scouting opens
// (useCollegeStatus); this is where the doubtful ones are settled, the three statuses are set by hand (one at a
// time, the draft class's underclassmen down a list, or a pasted list of names), and the follow-ups a status
// brings are done: the class he belongs in, and a transfer's new school.

import { useState } from "react";
import { useConfirm } from "../../../lib/ConfirmContext";
import { buttonClass } from "../../ui/Button";
import { POS_COLOR } from "../../../lib/uiTheme";
import { BLURB, CARD, CARD_PART, FIELD, FIELD_SM, NOTICE_BAD, NOTICE_WARN, TITLE } from "../shared/look";
import { AllStarChip, CollegeStatusChip } from "../ProspectRowMeta";
import StatusEditor from "./StatusEditor";
import DeclarationListsPanel from "./DeclarationListsPanel";
import type { ListPlayer } from "../../../lib/scouting/declarationLists";
import {
  COLLEGE_STATUSES, STATUS_LABEL, currentAllStar, currentStatus, dayLabel, dayOf, isWithdrawn, matchPastedNames, portalName, statusLine,
  type CollegeStatusKind, type PastedNames, type PortalCandidate, type PortalRow, type StatusProspect,
} from "../../../lib/scouting/collegeStatus";
import type { CollegeStatusState } from "./useCollegeStatus";

const LIST_CAP = 60;

function ago(iso: string, now: number): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (!Number.isFinite(m)) return "";
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function Who({ p }: { p: StatusProspect }) {
  return (
    <span className="min-w-0">
      {p.overall_rank != null && <span className="mr-2 tabular-nums text-ink-3">OVR {p.overall_rank}</span>}
      <span className="font-semibold text-ink">{p.name}</span>{" "}
      <span className={POS_COLOR[p.position] ?? "text-ink-3"}>{p.position}</span>
      <span className="text-ink-3"> · {p.school || "no school"} · {p.draft_class_year} class{p.eligible_thru_year != null ? ` · eligible thru ${p.eligible_thru_year}` : ""}</span>
    </span>
  );
}

function rowText(r: PortalRow): string {
  const day = r.transfer_date ? dayLabel(r.transfer_date.slice(0, 10)) : null;
  return [
    `${portalName(r)} ${r.position}`,
    `${r.origin ?? "no school"} → ${r.destination ?? "no school yet"}`,
    day && `entered ${day}`,
    isWithdrawn(r) ? "withdrew" : null,
  ].filter(Boolean).join(" · ");
}

function candidateWhy(c: PortalCandidate): string {
  const name = c.why === "same_name" ? "same name" : c.why === "spelling" ? "a letter or two apart" : "another first name";
  const school = c.school === "origin" ? "left his school" : c.school === "destination" ? "went to his school" : "not his school";
  return [name, school, c.samePosition ? null : `listed at ${c.row.position}`].filter(Boolean).join(" · ");
}

export default function CollegeStatusTab({ s, onOpenProspect, onSkip, skipOff }: {
  s: CollegeStatusState;
  /** Opens his page. */
  onOpenProspect?: (prospectId: string) => void;
  /** Don't add a declared player who isn't on the lists (a Due now mark). */
  onSkip?: (pl: ListPlayer) => Promise<string | null>;
  skipOff?: boolean;
}) {
  const confirm = useConfirm();
  const [now] = useState(() => Date.now());
  const [today] = useState(() => dayOf(new Date()));
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [undecidedOpen, setUndecidedOpen] = useState(false);
  const [undecidedAll, setUndecidedAll] = useState(false);
  const [quickDay, setQuickDay] = useState(today);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteKind, setPasteKind] = useState<CollegeStatusKind>("declared");
  const [pasteDay, setPasteDay] = useState(today);
  const [pasted, setPasted] = useState<PastedNames | null>(null);

  const { cycle, plan, checks } = s;
  const off = busy != null || s.saveState === "missing";
  const act = async (id: string, f: () => Promise<boolean>) => {
    setBusy(id);
    setNote(null);
    const ok = await f();
    setBusy(null);
    if (ok) setEditing((e) => (e === id ? null : e));
    return ok;
  };
  const moved = (failed: number, what: string) => setNote(failed ? `${failed} ${what} didn't save. Try again.` : null);

  const picks = (plan?.rows ?? []).filter((r) => r.state === "pick");
  const differs = (plan?.rows ?? []).filter((r) => r.state === "differs");
  const q = search.trim().toLowerCase();
  const found = q.length >= 2
    ? s.all.filter((p) => p.draft_round == null && `${p.name} ${p.school ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => (a.overall_rank ?? Infinity) - (b.overall_rank ?? Infinity) || a.name.localeCompare(b.name)).slice(0, 12)
    : [];
  const undecided = undecidedAll ? checks.undecided : checks.undecided.slice(0, LIST_CAP);
  const counts = COLLEGE_STATUSES.map((k) => ({ k, n: checks.withStatus.filter((w) => w.status.status === k).length }));
  const name = (p: StatusProspect) => (onOpenProspect
    ? <button type="button" onClick={() => onOpenProspect(p.id)} className="text-left underline-offset-2 hover:underline"><Who p={p} /></button>
    : <Who p={p} />);
  const li = "flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-2.5 text-[13px]";
  const small = buttonClass("secondary", "sm");

  async function moveAllClasses() {
    const n = checks.classMoves.length;
    if (!(await confirm({
      title: `Move ${n} ${n === 1 ? "prospect" : "prospects"} to the class his status puts him in?`,
      body: "Each one's Projected Draft Year changes (a returning or transferred prospect to the next class, a declared one to this draft's). His ranks and grades are untouched; a consensus rank only counts in the class it was uploaded for.",
      confirmLabel: "Move them",
    }))) return;
    setBusy("class-all");
    moved(await s.moveClass(checks.classMoves), n === 1 ? "move" : "moves");
    setBusy(null);
  }

  async function savePasted() {
    if (!pasted?.matched.length) return;
    const ok = await act("paste", () => s.setMany(pasted.matched.map((m) => m.prospect.id), pasteKind, pasteDay || null));
    if (ok) {
      setNote(`${pasted.matched.length} marked ${STATUS_LABEL[pasteKind]}.`);
      setPasted(null);
      setPasteText("");
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 text-[13px]">
      <section aria-labelledby="college-status-title" className={CARD}>
        <div className="px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 id="college-status-title" className={TITLE}>College status · {cycle}</h2>
            <span className="text-ink-3">
              {counts.map((c) => `${STATUS_LABEL[c.k]} ${c.n}`).join(" · ")}
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-ink-3">
                {s.portal?.fetchedAt
                  ? <>Portal list read {ago(s.portal.fetchedAt, now)}{plan ? <> · {plan.listed} QB / RB / WR / TE in it</> : null}</>
                  : s.reading ? "Reading the transfer portal…" : s.saveState === "missing" ? "Portal not read" : null}
              </span>
              <button type="button" onClick={s.recheck} disabled={s.reading} className={small}
                title="Read the portal list again now (otherwise it's at most half a day old; a fresh read at most once an hour)">
                {s.reading ? "Reading…" : "Re-check now"}
              </button>
            </span>
          </div>
          <p className={`mt-1.5 max-w-4xl ${BLURB}`}>
            Who declared for the {cycle} draft, who is back in school for the {cycle} season, and who transferred. A transfer fills
            itself in when CollegeFootballData&apos;s portal list has his name, his position and his school, and Declared, Returning
            and all-star invites the same way from the declaration lists below; anything less waits for you here, and you can set
            any of them by hand. The chip shows on the Prospects lists and the Big Board, and both can be filtered by it; in the
            draft (declared, an invite, or a senior out of eligibility) leads the Focus sort and Chart Next. A status is for this
            cycle only (September to August).
          </p>
        </div>
        {s.saveState === "missing" && (
          <div className={CARD_PART}><p className={NOTICE_WARN}>Run migration 140 (supabase/migrations/140_college_status.sql) in the Supabase SQL editor, then Re-check now. Until then no status can be saved and the portal isn&apos;t read.</p></div>
        )}
        {(s.listError || s.saveError || note) && (
          <div className={`${CARD_PART} space-y-2`}>
            {s.listError && <p className={NOTICE_WARN}>{s.listError}</p>}
            {s.saveError && s.saveState !== "missing" && <p role="alert" className={NOTICE_BAD}>{s.saveError}</p>}
            {note && <p role="status" className="text-ink-2">{note}</p>}
          </div>
        )}
      </section>

      <DeclarationListsPanel s={s} name={name} onSkip={onSkip} skipOff={skipOff} today={today} />

      {(picks.length > 0 || differs.length > 0) && (
        <section aria-labelledby="status-picks-title" className={CARD}>
          <div className="px-4 py-3.5">
            <h3 id="status-picks-title" className={TITLE}>From the portal, not sure <span className="ml-1 text-[13px] font-normal text-ink-3">{picks.length + differs.length}</span></h3>
            <p className={`mt-1 ${BLURB}`}>The portal lists someone who looks like one of yours. This is him saves the transfer and keeps it in step with the list; Not him never offers that entry for him again.</p>
          </div>
          <ul>
            {picks.map((r) => (
              <li key={r.prospect.id} className="border-t border-line px-4 py-2.5">
                {name(r.prospect)}
                <ul className="mt-1.5 space-y-1.5">
                  {r.candidates.map((c) => (
                    <li key={c.row.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="text-ink-2">{rowText(c.row)}</span>
                      <span className="text-ink-3">{candidateWhy(c)}</span>
                      <span className="ml-auto flex gap-2">
                        <button type="button" disabled={off} className={small} onClick={() => act(r.prospect.id, () => s.pick(r.prospect.id, c.row))}>This is him</button>
                        <button type="button" disabled={off} className={buttonClass("ghost", "sm")} onClick={() => act(r.prospect.id, () => s.notHim(r.prospect.id, c.row.key))}>Not him</button>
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
                  <span className="basis-full text-ink-2">
                    You have: {mine ? statusLine(mine) : "nothing"}. The portal lists: {r.row ? rowText(r.row) : "nothing"}.
                  </span>
                  <span className="ml-auto flex gap-2">
                    <button type="button" disabled={off} className={small} onClick={() => act(r.prospect.id, () => s.pick(r.prospect.id, r.row!))}>Take the portal&apos;s</button>
                    <button type="button" disabled={off} className={buttonClass("ghost", "sm")} title="Keep your status and stop showing this portal entry for him"
                      onClick={() => act(r.prospect.id, () => s.notHim(r.prospect.id, r.row!.key))}>Keep mine</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {checks.classMoves.length > 0 && (
        <section aria-labelledby="status-class-title" className={CARD}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5">
            <h3 id="status-class-title" className={TITLE}>In the wrong class for his status <span className="ml-1 text-[13px] font-normal text-ink-3">{checks.classMoves.length}</span></h3>
            <button type="button" disabled={off} onClick={() => { void moveAllClasses(); }} className={`ml-auto ${buttonClass("primary", "sm")}`}>
              {busy === "class-all" ? "Moving…" : `Move all ${checks.classMoves.length}`}
            </button>
            <p className={`basis-full ${BLURB}`}>A prospect who is returning or transferring plays the {cycle} season in college, so the {cycle + 1} draft is his first; one who declared, or a senior with an all-star invite, belongs in the {cycle} class.</p>
          </div>
          <ul>
            {checks.classMoves.map((m) => (
              <li key={m.prospect.id} className={li}>
                {name(m.prospect)}
                <CollegeStatusChip status={m.status} />
                <AllStarChip invite={m.allStar} />
                <button type="button" disabled={off} className={`ml-auto ${small}`}
                  title={m.raisesEligible ? `His Eligible Thru year (${m.prospect.eligible_thru_year}) is before ${m.toClass}: it is raised to ${m.toClass} with the move.` : undefined}
                  onClick={async () => { setBusy(m.prospect.id); moved(await s.moveClass([m]), "move"); setBusy(null); }}>
                  Move to {m.toClass}{m.raisesEligible ? " (and Eligible Thru)" : ""}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {checks.schoolMoves.length > 0 && (
        <section aria-labelledby="status-school-title" className={CARD}>
          <div className="px-4 py-3.5">
            <h3 id="status-school-title" className={TITLE}>A transfer whose school on file is the old one <span className="ml-1 text-[13px] font-normal text-ink-3">{checks.schoolMoves.length}</span></h3>
            <p className={`mt-1 ${BLURB}`}>Yours to time: his charted games stay as they are, and his school on the lists changes when you say. This never counts as due.</p>
          </div>
          <ul>
            {checks.schoolMoves.map((m) => (
              <li key={m.prospect.id} className={li}>
                {name(m.prospect)}
                <CollegeStatusChip status={m.status} />
                <button type="button" disabled={off} className={`ml-auto ${small}`}
                  title={m.conference ? `Sets his school to ${m.school} and his conference to ${m.conference}` : `Sets his school to ${m.school}; its conference isn't one the app knows, so that is left as it is`}
                  onClick={async () => { setBusy(m.prospect.id); moved(await s.moveSchool([m]), "school change"); setBusy(null); }}>
                  Set his school to {m.school}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="status-set-title" className={CARD}>
        <div className="flex flex-wrap items-center gap-2.5 px-4 py-3.5">
          <h3 id="status-set-title" className={TITLE}>Set a status</h3>
          <input className={`${FIELD} w-56`} aria-label="Find a prospect by name or school" placeholder="Name or school"
            value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="flex-1" />
          <button type="button" aria-expanded={pasteOpen} onClick={() => setPasteOpen((o) => !o)} className={`${buttonClass("secondary")} ${pasteOpen ? "bg-selected" : ""}`}>Paste a list</button>
        </div>
        {q.length >= 2 && (
          <ul>
            {found.length === 0 && <li className={`${li} text-ink-3`}>Nobody undrafted on your lists matches.</li>}
            {found.map((p) => {
              const st = currentStatus(p, cycle);
              return (
                <li key={p.id} className={li}>
                  {name(p)}
                  <CollegeStatusChip status={st} />
                  <AllStarChip invite={currentAllStar(p, cycle)} />
                  <span className="ml-auto">
                    <StatusEditor key={`${p.id}:${st?.status ?? ""}:${st?.on ?? ""}:${st?.to ?? ""}`} name={p.name} status={st} today={today} busy={busy === p.id}
                      onSave={(kind, on, to) => { void act(p.id, () => s.setStatus(p.id, kind, on, to)); }}
                      onClear={() => { void act(p.id, () => s.clear(p.id)); }} />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {pasteOpen && (
          <div className={`${CARD_PART} space-y-3`}>
            <p className={BLURB}>One name a line, as a site lists them (&quot;12. Jeremiah Smith, WR, Ohio State&quot; works). Everyone matched gets the status and day below; a name two of your prospects share needs its school or position on the line.</p>
            <textarea className="h-36 w-full rounded-[9px] border border-line-strong bg-ground px-3 py-2 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none"
              aria-label="Names, one a line" placeholder={"Jeremiah Smith, WR, Ohio State\nArch Manning, QB, Texas"}
              value={pasteText} onChange={(e) => { setPasteText(e.target.value); setPasted(null); }} />
            <div className="flex flex-wrap items-center gap-2">
              <select className={FIELD_SM} aria-label="Status for the pasted names" value={pasteKind} onChange={(e) => setPasteKind(e.target.value as CollegeStatusKind)}>
                {(["declared", "returning"] as const).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
              </select>
              <input type="date" className={FIELD_SM} aria-label="The day for the pasted names" value={pasteDay} onChange={(e) => setPasteDay(e.target.value)} />
              <button type="button" disabled={!pasteText.trim()} onClick={() => setPasted(matchPastedNames(pasteText, s.all))} className={small}>Match the names</button>
              {pasted && pasted.matched.length > 0 && (
                <button type="button" disabled={off} onClick={() => { void savePasted(); }} className={buttonClass("primary", "sm")}>
                  {busy === "paste" ? "Saving…" : `Mark ${pasted.matched.length} ${STATUS_LABEL[pasteKind]}`}
                </button>
              )}
            </div>
            {pasted && (
              <div className="space-y-2 text-ink-2">
                <p>
                  <span className="font-semibold text-ink">{pasted.matched.length} matched</span>
                  {pasted.matched.length > 0 && <>: {pasted.matched.map((m) => {
                    const had = currentStatus(m.prospect, cycle);
                    return `${m.prospect.name} (${m.prospect.position}, ${m.prospect.school || "no school"}${had ? `; now ${STATUS_LABEL[had.status]}` : ""})`;
                  }).join(", ")}</>}
                </p>
                {pasted.ambiguous.length > 0 && (
                  <p className="text-gold">{pasted.ambiguous.length} shared by two of yours (add the school or position to the line): {pasted.ambiguous.map((a) => a.line).join(" · ")}</p>
                )}
                {pasted.unmatched.length > 0 && (
                  <p className="text-ink-3">{pasted.unmatched.length} not on your lists: {pasted.unmatched.join(" · ")}</p>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="status-undecided-title" className={CARD}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5">
          <h3 id="status-undecided-title" className={TITLE}>{cycle} underclassmen with no status <span className="ml-1 text-[13px] font-normal text-ink-3">{checks.undecided.length}</span></h3>
          {checks.undecided.length > 0 && (
            <button type="button" aria-expanded={undecidedOpen} onClick={() => setUndecidedOpen((o) => !o)} className={`ml-auto ${buttonClass("secondary", "sm")} ${undecidedOpen ? "bg-selected" : ""}`}>
              {undecidedOpen ? "Hide" : "Show"}
            </button>
          )}
          <p className={`basis-full ${BLURB}`}>
            Everyone in your {cycle} class with eligibility left after it (Eligible Thru past {cycle}, or blank) who hasn&apos;t been marked: who the
            mid-January deadline is about. A senior out of eligibility has nothing to declare and isn&apos;t listed.
          </p>
        </div>
        {undecidedOpen && checks.undecided.length > 0 && (
          <>
            <div className={`${li} text-ink-2`}>
              <label className="flex items-center gap-2">Announced on
                <input type="date" className={FIELD_SM} value={quickDay} onChange={(e) => setQuickDay(e.target.value)} />
              </label>
              <span className="text-ink-3">The buttons below save with this day.</span>
            </div>
            <ul>
              {undecided.map((p) => (
                <li key={p.id} className={li}>
                  {name(p)}
                  <span className="ml-auto flex gap-2">
                    <button type="button" disabled={off} className={small} onClick={() => act(p.id, () => s.setStatus(p.id, "declared", quickDay || null))}>Declared</button>
                    <button type="button" disabled={off} className={small} onClick={() => act(p.id, () => s.setStatus(p.id, "returning", quickDay || null))}>Returning</button>
                  </span>
                </li>
              ))}
            </ul>
            {!undecidedAll && checks.undecided.length > LIST_CAP && (
              <div className={li}>
                <button type="button" onClick={() => setUndecidedAll(true)} className={buttonClass("link", "none")}>Show all {checks.undecided.length}</button>
                <span className="text-ink-3">In your OVR order; the unranked follow by name.</span>
              </div>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="status-all-title" className={CARD}>
        <div className="px-4 py-3.5">
          <h3 id="status-all-title" className={TITLE}>With a status this cycle <span className="ml-1 text-[13px] font-normal text-ink-3">{checks.withStatus.length}</span></h3>
        </div>
        {checks.withStatus.length === 0 ? (
          <p className={`${CARD_PART} text-ink-3`}>Nobody yet. Transfers and declarations show up as the portal and the lists give them; set one by hand above.</p>
        ) : (
          <ul>
            {checks.withStatus.map(({ prospect: p, status: st }) => (
              <li key={p.id} className={li}>
                {name(p)}
                <CollegeStatusChip status={st} />
                <AllStarChip invite={currentAllStar(p, cycle)} />
                {editing === p.id ? (
                  <span className="ml-auto">
                    <StatusEditor name={p.name} status={st} today={today} busy={busy === p.id}
                      onSave={(kind, on, to) => { void act(p.id, () => s.setStatus(p.id, kind, on, to)); }}
                      onClear={() => { void act(p.id, () => s.clear(p.id)); }}
                      onCancel={() => setEditing(null)} />
                  </span>
                ) : (
                  <>
                    <span className="text-ink-3">{statusLine(st)}</span>
                    {st.by === "list" && st.link && (
                      <a href={st.link} target="_blank" rel="noopener noreferrer" className="text-ink-3 underline-offset-2 hover:text-ink hover:underline">source</a>
                    )}
                    <span className="ml-auto flex gap-2">
                      {st.by !== "user" && st.key && (
                        <button type="button" disabled={off} className={buttonClass("ghost", "sm")}
                          title={st.by === "portal" ? "The portal entry isn't him: take the status off and never offer that entry for him again" : "The lists' entry isn't him: take the status (and an invite from it) off and never offer that entry for him again"}
                          onClick={() => act(p.id, () => s.notHim(p.id, st.key!))}>Not him</button>
                      )}
                      <button type="button" disabled={off} className={small} onClick={() => setEditing(p.id)}>Change</button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="sr-only" aria-live="polite">{busy ? "Saving" : ""}</p>
    </div>
  );
}
