// ============================================================
// Offline: the rows the acceptance fit is built on (stage 23 of the
// 2026-11-30 Finder rework plan).
//
// The answer to "did he say yes" comes from Sleeper's own record, not from
// the offer log. A completed trade names who sent the offer that went through
// (`creator`), so every offer of the user's that was accepted is known whether
// or not it was logged, and so is every offer the user said yes to. The log
// supplies the offers that did not go through.
//
// That matters because the log's accepted rows can't be trusted as they
// stand: the Trade Log's "Log in Attempted Trades" button wrote every
// completed trade as an accepted Finder offer the user sent, including the
// trades the other owner proposed (40 of the 73 it could be matched to).
// Stage 19's "Finder 87 / 175" was mostly that button.
//
//   sent      the user's offers: accepted = Sleeper trades the user proposed;
//             not accepted = logged offers answered no, countered or ignored
//   received  the mirror, with the user deciding: accepted = Sleeper trades
//             the other owner proposed; not accepted = logged received offers
//   others    completed trades between two other owners (accepted offers
//             only: a check, never a fit)
//   early     logged offers from before the league's trades were cached (late
//             April for most leagues): no Sleeper record to check them
//             against and no trade history behind the owner read, so a check
//
// Every row is read with the league as it stood: rosters with later moves
// undone, FantasyCalc's values that day, that week's saved odds, and the owner
// book (lib/helpers/owners/ownerBook.ts) built from only what came before.
// ============================================================

import {
  loadOffers, loadLeagues, loadLeagueMgmt, loadPlayers, loadOddsLookup, loadTransactions, Market, txTime, ageAt, dayOf, SEASON, isTradeLogOffer,
} from "./finderData";
import type { DirPlayer, LeagueHistory, Offer, OwnedPick, Tx } from "./finderData";
import { buildOwnerBook, type OwnerBookInput, type OwnerLeagueInput, type OwnerTrade, type TeamOwnerRead } from "../../lib/helpers/owners/ownerBook";
import type { AcceptFacts, AcceptPiece } from "../../lib/helpers/acceptance/acceptanceModel";
import { GENERATOR_MODEL } from "../../lib/helpers/generator/tradeBoard";
import { duesAmount } from "../../lib/helpers/generator/leagueDues";
import type { TradeAttempt } from "../../lib/types";

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** A pick this many seasons out or more makes the owner who trades it pay dues ahead (generator.json). */
export const FAR_PICK_SEASONS = GENERATOR_MODEL.dues.fromYearsOut;
const SEASON_START = Date.UTC(SEASON, 8, 3);
/** A side under this much market value isn't a real offer (a throw-in for nothing). */
export const MIN_SIDE_VALUE = 300;

export type RowSet = "sent" | "received" | "others" | "early";

export interface RowPiece extends AcceptPiece {
  kind: "player" | "pick";
  id: string;
  name: string;
  redraft: number;
  /** A player: 1 = the most valuable player on the roster he would leave. */
  rank: number | null;
  /** A pick two or more seasons out (FAR_PICK_SEASONS): the one a league's dues have to be paid ahead for. */
  far: boolean;
  /** A player the deciding owner would give: the owner book's chance he leaves in a trade within 60 days. */
  chance: number | null;
  age: number | null;
}

export interface AccRow {
  key: string;
  set: RowSet;
  y: 0 | 1;
  status: string;
  source: string;
  leagueId: string;
  at: number;
  decider: number;
  proposer: number;
  /** The owner who decides (the unit rows are held out by). */
  deciderOwner: string;
  /** What the decider would get / give. */
  gets: RowPiece[];
  gives: RowPiece[];
  facts: AcceptFacts;
  /** Other things worth a look that the model doesn't take. */
  extra: Record<string, number>;
}

export interface AcceptanceData {
  rows: AccRow[];
  userFound: boolean;
  /** How the log stands next to Sleeper's record (the report's first section and the base rate). */
  audit: {
    offers: number;
    tradeLogRows: number;
    tradeLogMatched: number;
    tradeLogOtherProposed: number;
    /** When the button was first used, and offers marked accepted from the Calculator / Finder before and after. */
    tradeLogFirst: number | null;
    markedAcceptedBefore: number;
    markedAcceptedAfter: number;
    userTrades: number;
    userProposed: number;
    otherProposed: number;
    /** The user's accepted proposals inside the log's span: in the log at all (either path), marked from the Calculator / Finder. */
    proposedInSpan: number;
    proposedLogged: number;
    proposedLoggedAsOffer: number;
    /** Logged sent offers that weren't accepted, inside the span the trade cache covers. */
    declinedInSpan: number;
    silentInSpan: number;
    logFrom: number;
    logTo: number;
    dropped: Record<string, number>;
  };
}

const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const median = (xs: readonly number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

export function buildAcceptanceData(opts: { others?: boolean; log?: (msg: string) => void } = {}): AcceptanceData {
  const say = opts.log ?? (() => {});
  // The user's Management Hub rows: each league's dues and the "picks traded" box.
  const mgmt = loadLeagueMgmt();
  const market = new Market();
  const directory = loadPlayers();
  const leagues = loadLeagues();
  const oddsOf = loadOddsLookup();
  const offers = loadOffers();
  const txByLeague = loadTransactions();

  // This season's rookie picks before the draft: FantasyCalc's numbers as the app saved them on the offers (its
  // list no longer carries those picks). Stage 19's curve.
  {
    const points = new Map<string, Array<{ day: number; value: number }>>();
    for (const o of offers) {
      for (const p of [...o.give_picks, ...o.receive_picks]) {
        const m = /^2026 (\d)\.(\d\d)/.exec(p.label);
        if (!m || !(p.value > 0)) continue;
        const k = `${m[1]}.${Number(m[2])}`;
        if (!points.has(k)) points.set(k, []);
        points.get(k)!.push({ day: dayOf(Date.parse(o.attempted_at)), value: p.value });
      }
    }
    const roundFallback = [0, 3000, 1500, 1000, 750, 200];
    market.setRookiePickCurve((slot, round, day) => {
      for (const s of [Math.round(slot), Math.round(slot) - 1, Math.round(slot) + 1, Math.round(slot) - 2, Math.round(slot) + 2]) {
        const list = points.get(`${round}.${s}`);
        if (!list?.length) continue;
        const near = list.filter((p) => Math.abs(p.day - day) <= 25);
        return median((near.length ? near : list).map((p) => p.value));
      }
      return roundFallback[round] ?? 0;
    });
  }

  // ── The user ───────────────────────────────────────────────
  let userId: string | null = null;
  {
    const votes = new Map<string, number>();
    for (const o of offers) {
      const lg = leagues.get(o.league_id);
      if (!lg) continue;
      const rosters = lg.rostersAt(Date.parse(o.attempted_at));
      for (const p of o.give_players) for (const [rid, set] of rosters) {
        if (rid === o.partner_roster_id || !set.has(p.player_id)) continue;
        const owner = lg.ownerId(rid);
        if (owner) votes.set(owner, (votes.get(owner) ?? 0) + 1);
      }
    }
    userId = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  const myRid = new Map<string, number>();
  for (const lg of leagues.values()) { const r = lg.rosterOfUser(userId); if (r != null) myRid.set(lg.id, r); }

  // ── Trades, the cache's reach, startup drafts ──────────────
  const startupEnd = (lg: LeagueHistory) => {
    let end = 0;
    for (const d of lg.file.drafts) if ((d.settings?.rounds ?? 0) > 6) end = Math.max(end, Number(d.last_picked ?? d.start_time ?? 0));
    return end;
  };
  const cacheStart = new Map<string, number>();
  const allTrades: OwnerTrade[] = [];
  const rawTrades = new Map<string, Tx[]>();
  for (const [id, list] of txByLeague) {
    if (!leagues.get(id)) continue;
    cacheStart.set(id, Math.min(...list.map(txTime)));
    const keep = (list as Tx[]).filter((t) => t.type === "trade");
    rawTrades.set(id, keep);
    for (const t of keep) {
      allTrades.push({
        leagueId: id, at: txTime(t), rosters: (t.roster_ids ?? []).map(Number), adds: t.adds ?? {}, drops: t.drops ?? {},
        picks: (t.draft_picks ?? []).map((p) => ({ ...p, season: String(p.season) })), creator: t.creator ?? null,
      });
    }
  }
  allTrades.sort((a, b) => a.at - b.at);
  /** From here on Sleeper's record of the league's trades is whole. */
  const covered = (lgId: string, at: number) => at >= (cacheStart.get(lgId) ?? Infinity) + DAY;

  // ── A league on a date ─────────────────────────────────────
  interface Snap {
    lg: LeagueHistory; at: number; rosters: Map<number, Set<string>>;
    sorted: Map<number, Array<{ id: string; value: number }>>;
    /** 1 = the strongest roster this season (top ten by redraft value). */
    strengthRank: Map<number, number>;
    picks: OwnedPick[];
    qbCut: number;
  }
  function snapshot(lg: LeagueHistory, at: number, place: ReadonlyArray<readonly [string, number]> = []): Snap {
    const rosters = lg.rostersAt(at);
    for (const [pid, rid] of place) {
      for (const set of rosters.values()) set.delete(pid);
      rosters.get(rid)?.add(pid);
    }
    const sorted = new Map<number, Array<{ id: string; value: number }>>();
    const strength: Array<{ rid: number; s: number }> = [];
    for (const [rid, set] of rosters) {
      const list = [...set].filter((id) => directory[id]).map((id) => ({ id, value: market.dyn(id, at) })).sort((a, b) => b.value - a.value);
      sorted.set(rid, list);
      const red = [...set].map((id) => market.red(id, at)).sort((a, b) => b - a).slice(0, 10);
      strength.push({ rid, s: sum(red) });
    }
    strength.sort((a, b) => b.s - a.s);
    return {
      lg, at, rosters, sorted, strengthRank: new Map(strength.map((x, i) => [x.rid, i + 1])), picks: lg.picksAt(at),
      qbCut: market.positionCut("QB", 32, at),
    };
  }
  /** A pick's market value that day: this season's by its slot, later ones by round, moved to the early / mid / late
   *  price by where the team it came from stands (the weakest third of the league = early). */
  function pickValue(snap: Snap, season: number, round: number, orig: number): number {
    if (round > 4) return 0;
    if (season === SEASON) {
      const own = snap.picks.find((p) => Number(p.season) === season && p.round === round && Number(p.roster_id) === orig);
      const slot = own?.slot ? Number(own.slot.split(".")[1]) : undefined;
      return market.pick(season, round, snap.at, { slot });
    }
    const n = snap.rosters.size, rank = snap.strengthRank.get(orig) ?? Math.ceil(n / 2);
    const band = rank > (2 * n) / 3 ? "early" : rank <= n / 3 ? "late" : "mid";
    // FantasyCalc lists two classes ahead; the third takes the second's price.
    return market.pick(Math.min(season, SEASON + 2), round, snap.at, { band });
  }
  const playerPiece = (snap: Snap, pid: string, holder: number): RowPiece => {
    const d: DirPlayer | undefined = directory[pid];
    const list = snap.sorted.get(holder) ?? [];
    const i = list.findIndex((p) => p.id === pid);
    return {
      kind: "player", id: pid, name: d?.full_name ?? pid, position: d?.position ?? null, pick: false,
      value: market.dyn(pid, snap.at), redraft: market.red(pid, snap.at), age: d ? ageAt(d, snap.at) : null, far: false,
      rank: i >= 0 ? i + 1 : null, chance: null,
    };
  };
  const pickPiece = (snap: Snap, season: number, round: number, orig: number): RowPiece => ({
    kind: "pick", id: `${season}-${round}-${orig}`, name: `${season} round ${round}`, position: null, pick: true, far: season >= SEASON + FAR_PICK_SEASONS,
    value: pickValue(snap, season, round, orig), redraft: 0, age: null, rank: null, chance: null,
  });

  // ── The owner book as the app would have built it that day ──
  const dayCache = new Map<number, { players: OwnerBookInput["players"]; values: Record<string, number> }>();
  const dayInfo = (at: number) => {
    const day = Math.floor(at / DAY);
    let hit = dayCache.get(day);
    if (!hit) {
      const players: OwnerBookInput["players"] = {};
      for (const [id, p] of Object.entries(directory)) players[id] = { position: p.position, age: ageAt(p, at), years_exp: p.years_exp };
      const values: Record<string, number> = {};
      for (const a of market.assets) { if (!a.sleeperId) continue; const v = market.dyn(String(a.sleeperId), at); if (v > 0) values[String(a.sleeperId)] = v; }
      hit = { players, values };
      dayCache.set(day, hit);
      if (dayCache.size > 40) dayCache.delete(dayCache.keys().next().value as number);
    }
    return hit;
  };
  const rosterDayCache = new Map<string, Map<number, Set<string>>>();
  const rostersOnDay = (lg: LeagueHistory, at: number) => {
    const day = Math.floor(at / DAY), key = `${lg.id}|${day}`;
    let hit = rosterDayCache.get(key);
    if (!hit) { hit = lg.rostersAt(day * DAY); rosterDayCache.set(key, hit); }
    return hit;
  };
  const leagueInput = (lg: LeagueHistory, rosters: Map<number, Set<string>>): OwnerLeagueInput => ({
    leagueId: lg.id, name: lg.file.league.name, startupEnd: startupEnd(lg),
    rosters: lg.file.rosters.map((r) => ({ rosterId: Number(r.roster_id), ownerId: r.owner_id, coOwners: r.co_owners ?? null, players: [...(rosters.get(Number(r.roster_id)) ?? [])] })),
    names: Object.fromEntries(lg.file.users.map((u) => [u.user_id, u.display_name])),
  });
  const leaguesOf = new Map<string, LeagueHistory[]>();
  const leaguesOfOwner = (owner: string | null): LeagueHistory[] => {
    if (!owner) return [];
    let hit = leaguesOf.get(owner);
    if (!hit) { hit = [...leagues.values()].filter((lg) => lg.rosterOfUser(owner) != null); leaguesOf.set(owner, hit); }
    return hit;
  };
  const attemptsAll: Array<TradeAttempt & { atMs: number }> = offers.map((o) => ({
    id: o.id, user_id: "", league_id: o.league_id, partner_roster_id: o.partner_roster_id, partner_name: o.partner_name,
    give_players: o.give_players, give_picks: o.give_picks, receive_players: o.receive_players, receive_picks: o.receive_picks,
    source: o.source as TradeAttempt["source"], initiated_by: o.initiated_by, status: o.status as TradeAttempt["status"],
    counter_details: null, attempted_at: o.attempted_at, resolved_at: null, atMs: Date.parse(o.attempted_at),
  }));
  /** The book the app would hold for `owner` (their leagues, trades and log up to that moment). */
  function bookAt(owner: string | null, snap: Snap, withLog: boolean) {
    const at = snap.at;
    const own = leaguesOfOwner(owner);
    const set = own.some((l) => l.id === snap.lg.id) ? own : [...own, snap.lg];
    const info = dayInfo(at);
    return buildOwnerBook({
      leagues: set.map((lg) => leagueInput(lg, lg.id === snap.lg.id ? snap.rosters : rostersOnDay(lg, at))),
      trades: allTrades.filter((t) => t.at < at), now: at, players: info.players, values: info.values,
      odds: (lid, rid) => oddsOf(lid, rid, at)?.playoff ?? null,
      attempts: withLog ? attemptsAll.filter((a) => a.atMs < at - HOUR) : [],
      myOwnerId: owner, detailLeagues: new Set([snap.lg.id]),
    });
  }

  // ── A row ──────────────────────────────────────────────────
  const dropped: Record<string, number> = {};
  const drop = (why: string) => { dropped[why] = (dropped[why] ?? 0) + 1; };
  const rows: AccRow[] = [];
  function addRow(base: Omit<AccRow, "facts" | "extra" | "deciderOwner">, snap: Snap, viewer: string | null, extra: Record<string, number> = {}): void {
    const { gets, gives, decider, proposer, set } = base;
    if (!gets.length || !gives.length) return drop(`${set}: nothing on one side`);
    if (sum(gets.map((p) => p.value)) < MIN_SIDE_VALUE || sum(gives.map((p) => p.value)) < MIN_SIDE_VALUE) return drop(`${set}: a side worth under ${MIN_SIDE_VALUE}`);
    const lg = snap.lg;
    const book = bookAt(viewer, snap, set === "sent" || set === "early");
    const deciderRead: TeamOwnerRead | null = book.team(lg.id, decider);
    const proposerRead: TeamOwnerRead | null = book.team(lg.id, proposer);
    // The record between the two owners sits on whichever of them isn't the book's own user.
    const deals = (deciderRead?.mine ? proposerRead?.deals : deciderRead?.deals) ?? null;
    for (const p of gives) if (p.kind === "player") p.chance = deciderRead?.players.get(p.id)?.chance ?? null;
    const asks = deciderRead?.asks ?? [];
    const wantsMine = set === "sent" && gets.some((p) => asks.some((a) => a.kind === "asked" && (a.ref === p.id || a.ref === p.name)));
    const movingHis = set === "sent" && gives.some((p) => asks.some((a) => a.kind === "move" && a.ref === p.id));
    const odds = oddsOf(lg.id, decider, snap.at);
    const roster = snap.sorted.get(decider) ?? [];
    const capableQbs = roster.filter((p) => directory[p.id]?.position === "QB" && p.value >= snap.qbCut).length;
    const facts: AcceptFacts = {
      gets: gets.map(({ value, pick, position }) => ({ value, pick, position })),
      gives: gives.map(({ value, pick, position }) => ({ value, pick, position })),
      deals: deals?.anywhere ?? 0,
      capableQbs,
    };
    const ownPicks = snap.picks.filter((p) => Number(p.owner_id) === decider);
    const rosterValue = sum(roster.map((p) => p.value)) + sum(ownPicks.map((p) => pickValue(snap, Number(p.season), p.round, Number(p.roster_id))));
    rows.push({
      ...base,
      deciderOwner: lg.ownerId(decider) ?? `${lg.id}|${decider}`,
      facts,
      extra: {
        ...extra,
        // What the model was offered and didn't take (the report's "left out" table). −1 = no reading.
        appetite: deciderRead ? deciderRead.appetite : 1,
        playoffOdds: odds ? odds.playoff / 100 : -1,
        wantsMine: wantsMine ? 1 : 0,
        movingHis: movingHis ? 1 : 0,
        inSeason: snap.at >= SEASON_START ? 1 : 0,
        rosterValue,
        strengthRank: (snap.strengthRank.get(decider) ?? 0) / Math.max(1, snap.rosters.size),
        proposerStrengthRank: (snap.strengthRank.get(proposer) ?? 0) / Math.max(1, snap.rosters.size),
        titleOdds: odds ? odds.title / 100 : -1,
        proposerOdds: (() => { const o = oddsOf(lg.id, proposer, snap.at); return o ? o.playoff / 100 : -1; })(),
        redraftNet: sum(gets.map((p) => p.redraft)) - sum(gives.map((p) => p.redraft)),
        dealsHere: deals?.here ?? 0,
        expected60: deciderRead?.expected60 ?? 0,
        hardAsked: gives.filter((p) => p.kind === "player" && deciderRead?.players.get(p.id)?.hard).length,
        unvalued: [...gets, ...gives].filter((p) => !(p.value > 0)).length,
        month: new Date(snap.at).getUTCMonth() + 1,
        rookieDraftDone: lg.rookieDraftStart != null && snap.at >= lg.rookieDraftStart ? 1 : 0,
        // The league's dues as the user's Management Hub holds them (−1 = no row for the league).
        duesRule: mgmt.has(lg.id) ? (mgmt.get(lg.id)!.picks_traded ? 1 : 0) : -1,
        duesAmount: mgmt.has(lg.id) ? duesAmount(mgmt.get(lg.id)!.amount) ?? 0 : -1,
      },
    });
  }

  // ── Completed trades ───────────────────────────────────────
  const userTrades: Array<{ key: string; lg: string; at: number; other: number; mine: boolean; ids: Set<string>; nPicks: number; logged: Set<string> }> = [];
  let n = 0;
  for (const [lgId, list] of rawTrades) {
    const lg = leagues.get(lgId)!;
    const me = myRid.get(lgId) ?? null;
    const cut = startupEnd(lg);
    for (const t of list) {
      const rids = (t.roster_ids ?? []).map(Number);
      if (rids.length !== 2) { drop("trade: not two teams"); continue; }
      const at = txTime(t);
      if (at <= cut) { drop("trade: during the startup draft"); continue; }
      const creatorRid = lg.rosterOfUser(t.creator ?? null);
      const withUser = me != null && rids.includes(me);
      if (creatorRid == null || !rids.includes(creatorRid)) { drop("trade: proposer not one of the two teams"); continue; }
      const proposer = creatorRid, decider = rids.find((r) => r !== proposer)!;
      if (withUser) {
        userTrades.push({ key: `tx:${t.transaction_id}`, lg: lgId, at, other: rids.find((r) => r !== me)!, mine: proposer === me, ids: new Set([...Object.keys(t.adds ?? {}), ...Object.keys(t.drops ?? {})]), nPicks: (t.draft_picks ?? []).length, logged: new Set() });
      } else if (!opts.others) continue;
      const snap = snapshot(lg, at - 1000);
      const sideOf = (to: number, from: number): RowPiece[] => [
        ...Object.entries(t.adds ?? {}).filter(([, dest]) => Number(dest) === to).map(([pid]) => playerPiece(snap, pid, from)),
        ...(t.draft_picks ?? []).filter((p) => Number(p.owner_id) === to).map((p) => pickPiece(snap, Number(p.season), p.round, Number(p.roster_id))),
      ];
      const set: RowSet = !withUser ? "others" : proposer === me ? "sent" : "received";
      addRow({
        key: `tx:${t.transaction_id}`, set, y: 1, status: "ACCEPTED", source: "SLEEPER", leagueId: lgId, at: at - 1000, decider, proposer,
        gets: sideOf(decider, proposer), gives: sideOf(proposer, decider),
      }, snap, set === "others" ? lg.ownerId(proposer) : userId);
      if (++n % 250 === 0) say(`  ${n} trades read`);
    }
  }

  // ── The log ────────────────────────────────────────────────
  // SEEN_NO_ANSWER: he saw it and never answered, a whole no (fit-acceptance.ts weighs only NO_RESPONSE as part of one).
  const NO = new Set(["DECLINED", "NO_RESPONSE", "COUNTERED", "SEEN_NO_ANSWER"]);
  const isTradeLogRow = isTradeLogOffer;
  let tradeLogRows = 0, tradeLogMatched = 0, tradeLogOther = 0;
  const tradeLogFirst = Math.min(...(offers as Array<Offer & { resolved_at?: string | null }>).filter(isTradeLogRow).map((o) => Date.parse(o.attempted_at)));
  const markedAccepted = (offers as Array<Offer & { resolved_at?: string | null }>).filter((o) => o.status === "ACCEPTED" && o.initiated_by === "ME" && !isTradeLogRow(o));
  const logFrom = Date.parse(offers[0]?.attempted_at ?? ""), logTo = Date.parse(offers[offers.length - 1]?.attempted_at ?? "");
  for (const o of offers as Array<Offer & { resolved_at?: string | null }>) {
    const lg = leagues.get(o.league_id);
    const me = myRid.get(o.league_id);
    if (!lg || me == null) { drop("offer: league or the user's team not on file"); continue; }
    const at0 = Date.parse(o.attempted_at);
    const ids = [...o.give_players, ...o.receive_players].map((p) => p.player_id);
    if (o.status === "ACCEPTED" && o.initiated_by === "ME") {
      // Which completed trade is this? (The trade itself is the row; the log only says whether it was logged.)
      const nPicks = o.give_picks.length + o.receive_picks.length;
      let best: (typeof userTrades)[number] | null = null, bestScore = 0;
      for (const t of userTrades) {
        if (t.lg !== o.league_id || t.other !== o.partner_roster_id) continue;
        const overlap = ids.filter((id) => t.ids.has(id)).length;
        const union = new Set([...ids, ...t.ids]).size;
        const score = union ? overlap / union : nPicks > 0 && t.nPicks > 0 && Math.abs(t.at - at0) < 45 * DAY ? 0.6 : 0;
        if (score > bestScore) { best = t; bestScore = score; }
      }
      const tradeLog = isTradeLogRow(o);
      if (tradeLog) tradeLogRows++;
      if (best && bestScore >= 0.5) {
        best.logged.add(tradeLog ? "tradeLog" : "offer");
        if (!tradeLog && o.resolved_at) best.logged.add(Date.parse(o.resolved_at) - at0 >= 5 * 60_000 ? "offerAhead" : "offerAfter");
        if (tradeLog) { tradeLogMatched++; if (!best.mine) tradeLogOther++; }
        continue;
      }
      // No trade on file to match: before the cache's reach it is all there is, and only a row marked from the
      // Calculator or the Finder says the user sent it.
      if (tradeLog || covered(o.league_id, at0)) { drop(tradeLog ? "offer: Trade Log row with no trade on file" : "offer: accepted, no matching trade on file"); continue; }
    }
    const sentRow = o.initiated_by === "ME";
    if (o.status !== "ACCEPTED" && !NO.has(o.status)) { drop("offer: still open"); continue; }
    if (sentRow && o.source !== "FINDER" && o.source !== "CALCULATOR") { drop("offer: a Never Accept note, not an offer"); continue; }
    if (!sentRow && o.status === "ACCEPTED") { drop("offer: received and accepted (the trade itself is the row)"); continue; }
    // The moment before its players moved: a row is often logged after the fact.
    const idSet = new Set(ids);
    const fitAt = (t: number) => {
      if (idSet.size === 0) return 1;
      const rosters = lg.rostersAt(t);
      let ok = 0;
      for (const p of o.receive_players) if (rosters.get(o.partner_roster_id)?.has(p.player_id)) ok++;
      for (const p of o.give_players) if (rosters.get(me)?.has(p.player_id)) ok++;
      return ok / idSet.size;
    };
    let best = { t: at0, fit: fitAt(at0) };
    if (best.fit < 1) {
      for (const e of lg.changeTimes(idSet, at0 - 240 * DAY, at0)) {
        const fit = fitAt(e - 1000);
        if (fit > best.fit) best = { t: e - 1000, fit };
        if (fit === 1) break;
      }
    }
    const place: Array<[string, number]> = best.fit < 1
      ? [...o.receive_players.map((p): [string, number] => [p.player_id, o.partner_roster_id]), ...o.give_players.map((p): [string, number] => [p.player_id, me])]
      : [];
    const snap = snapshot(lg, best.t, place);
    const picksOf = (list: Offer["give_picks"]): RowPiece[] => list.map((p) => {
      const [season, round, orig] = p.key.split("-").map(Number);
      return Number.isFinite(season) && Number.isFinite(round) ? pickPiece(snap, season, round, Number.isFinite(orig) ? orig : 0) : null;
    }).filter((p): p is RowPiece => !!p);
    const mine: RowPiece[] = [...o.give_players.map((p) => playerPiece(snap, p.player_id, me)), ...picksOf(o.give_picks)];
    const theirs: RowPiece[] = [...o.receive_players.map((p) => playerPiece(snap, p.player_id, o.partner_roster_id)), ...picksOf(o.receive_picks)];
    const set: RowSet = !covered(o.league_id, at0) ? "early" : sentRow ? "sent" : "received";
    if (set === "early" && !sentRow) { drop("offer: received before the trade cache"); continue; }
    addRow({
      key: `offer:${o.id}`, set, y: o.status === "ACCEPTED" ? 1 : 0, status: o.status, source: o.source, leagueId: lg.id, at: best.t,
      decider: sentRow ? o.partner_roster_id : me, proposer: sentRow ? me : o.partner_roster_id,
      gets: sentRow ? mine : theirs, gives: sentRow ? theirs : mine,
    }, snap, userId, {
      shiftDays: (at0 - best.t) / DAY, rosterFit: best.fit,
      // Minutes from logging the offer to marking its answer: under five, the answer was known when it was logged.
      answerGapMin: o.resolved_at ? (Date.parse(o.resolved_at) - at0) / 60_000 : -1,
    });
    if (++n % 250 === 0) say(`  ${n} rows read`);
  }

  // The user's earlier offers to the same owner, as the log had them at each row's moment.
  {
    const sentRows = rows.filter((r) => r.set === "sent" || r.set === "early");
    for (const r of sentRows) {
      const before = offers.filter((o) => o.league_id === r.leagueId && o.partner_roster_id === r.decider && o.initiated_by === "ME"
        && Date.parse(o.attempted_at) < r.at - HOUR && NO.has(o.status) && (o.source === "FINDER" || o.source === "CALCULATOR"));
      r.extra.priorNo = before.length;
      r.extra.priorNo60 = before.filter((o) => Date.parse(o.attempted_at) > r.at - 60 * DAY).length;
    }
  }

  // How each completed trade of the user’s stands in the log.
  {
    const byKey = new Map(rows.map((r) => [r.key, r]));
    for (const t of userTrades) {
      const r = byKey.get(t.key);
      if (!r) continue;
      r.extra.loggedAsOffer = t.logged.has("offer") ? 1 : 0;
      r.extra.loggedAhead = t.logged.has("offerAhead") ? 1 : 0;
      r.extra.loggedTradeLog = t.logged.has("tradeLog") ? 1 : 0;
    }
  }

  const span = (t: { lg: string; at: number }) => t.at >= logFrom && t.at <= logTo + 2 * DAY && covered(t.lg, t.at);
  const proposed = userTrades.filter((t) => t.mine);
  const sentNo = rows.filter((r) => r.set === "sent" && r.y === 0);
  return {
    rows, userFound: !!userId,
    audit: {
      offers: offers.length, tradeLogRows, tradeLogMatched, tradeLogOtherProposed: tradeLogOther,
      tradeLogFirst: Number.isFinite(tradeLogFirst) ? tradeLogFirst : null,
      markedAcceptedBefore: markedAccepted.filter((o) => Date.parse(o.attempted_at) < tradeLogFirst + 14 * DAY).length,
      markedAcceptedAfter: markedAccepted.filter((o) => Date.parse(o.attempted_at) >= tradeLogFirst + 14 * DAY).length,
      userTrades: userTrades.length, userProposed: proposed.length, otherProposed: userTrades.length - proposed.length,
      proposedInSpan: proposed.filter(span).length,
      proposedLogged: proposed.filter((t) => span(t) && t.logged.size > 0).length,
      proposedLoggedAsOffer: proposed.filter((t) => span(t) && t.logged.has("offer")).length,
      declinedInSpan: sentNo.length, silentInSpan: sentNo.filter((r) => r.status === "NO_RESPONSE").length,
      logFrom, logTo, dropped,
    },
  };
}
