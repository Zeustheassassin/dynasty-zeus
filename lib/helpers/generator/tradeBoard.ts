// ============================================================
// The trade generator (stage 24 of the 2026-11-30 Trade Finder rework plan).
// Pure: the league's value engine, the user's roster and what is known about
// each other owner in; a ranked board of offers out. The new Finder screen
// (stage 25), the Calculator's target mode (26) and the all-leagues board
// (28) read it. Nothing here is shared with the old Finder.
// ============================================================
// Three reads of every offer, the plan's 11/30 call:
//
//   would he say yes      the acceptance model (../acceptance/acceptanceModel.ts)
//   does it make sense    what the trade is worth to HIS team, read the way
//   for his team          owners in his spot trade (./tradeGain.ts
//                         otherProfile). Under a floor, or `senseless` by the
//                         engine, the offer is never shown
//   does it help the      what it is worth to the user's team, by the user's
//   user                  own Direction
//
// Rank = the chance of a yes, squared, × what the trade is worth to the user.
// The plan's call was chance × gain. The chance is the half that has been
// checked against answers (stage 23, held out by owner); the gain can't be,
// and it runs from a few hundred to several thousand on one board, so in a
// plain product it decides the order almost alone. Squared, the chance
// counts as much as the gain does, which is also the user's own order of
// priorities (fewer offers that are never accepted, then the size of the
// win). The completed trades the generator can rebuild are too few to tell
// the two orders apart (scripts/model/fit-generator.ts section 3): this is
// a call, `chancePower` in models/generator.json.
//
// Two passes, because a full read of a trade costs about half a millisecond
// and a team can be paired with another in tens of thousands of ways:
//
//   1  every shape up to three pieces for two, on numbers that cost nothing:
//      the two packages at the market's price, the acceptance model, and each
//      piece's worth to each team taken one at a time (one engine read a
//      piece). The cuts that need nothing else are applied here.
//   2  the best few per owner are read in full by the engine (the lineups
//      with every piece moved at once), the gains are worked out exactly,
//      and the rest of the cuts are applied.
//
// What is cut, and nothing else (each from the user's answers or a measured
// number in models/generator.json; the old Finder's ~30 scoring terms and
// its gates are gone, HANDOFF §10 lists each one's fate):
//
//   • he is asked to come out more than 7% behind at owners' prices (no
//     lowball; the user: "I wouldn't want the embarrassment"). Until stage C
//     of the 2026-12-04 answers plan it was 14% on the market's prices, where
//     the owner who said yes came out in three accepted offers out of four;
//     the user read offers 5% to 13% in his favour as "they're giving up way
//     too much"
//   • the user comes out behind on the market by more than the user's own
//     rule allows (5%; a team with a real title shot up to 5% more per title
//     point gained, 25% at most: the answers on 8.2 and 8.4)
//   • both of those lines read the edge at owners' prices, not the market's
//     (seenShare, stage A of the 2026-12-04 answers plan): a player 24 or
//     under who isn't falling on the market is held 15% over his price, one
//     of 25 half that. Every such young player is also read by both teams at
//     least as a pick of his price is (heldYoung: the cornerstone top-up,
//     widened). From the first 50 "Makes no sense" answers: the user gave a
//     22- or 23-year-old at an even market edge in 12 of 14 "giving up way
//     too much". A pick past the first half of the 2nd round is priced under
//     the market there too (stage C, lateShare: 70%, a 3rd 50%, later 35%)
//   • a young player goes, either way, for a return whose best piece is such
//     a late pick (stage C, lateForYoung; the user: "guys dont usually trade
//     younger players etc for back half second round picks and worse unless
//     the young player is on a true decline of value trend")
//   • the quarterback room, both teams', in a league that starts two (stage
//     B, qbRoomBreak): no fourth capable QB unless one goes back, a third
//     only when elite or cheap, never under two starters when it had more
//   • positional need, both teams' (stage D, unneededAt): no tight end comes
//     to a team that already holds as many at least as valuable as the league
//     starts there, unless one goes back (the user's answers: Kyle Pitts
//     offered to the owners of Trey McBride, and of Brock Bowers and Colston
//     Loveland: "they don't need TE")
//   • an owner selling or tanking (stage E, sellerVetWhy) never gets a running
//     back of 26 or older (a second contract), nor a return whose best piece
//     is a player of 26 or older ("they're tanking: they don't want
//     second-contract running backs", "wrong timeline")
//   • the chance of a yes is under half a typical offer's; or under a
//     typical offer's without a gain in the top fifth
//   • the trade is worth too little to the user to be worth an offer
//   • the trade isn't worth an offer to HIS team either (the same bar, read
//     the way owners in his spot trade), or the engine calls it senseless
//     for him. The first run without this bar filled every board with
//     offers like one first-round pick for two: the acceptance model was
//     fitted on offers the user thought worth sending, and says little
//     about ones nobody would send
//   • a team built for a later season would get an aging player (any piece;
//     lateVetWhy below, the user's 12/01 answer: an older running back is out
//     whether he starts or not, a quarterback of Stafford's or Geno Smith's
//     age too, one of Hurts' age is fine; a receiver or tight end from 29;
//     anyone younger by the fitted chance he still starts in the team's
//     season, a backup read as kindly as a starter of his age)
//   • a young cornerstone is read at least as a pick is, by both teams, and a
//     team that isn't pushing lets a cornerstone quarterback go only for a
//     clear overpay (stage 28a, tradeGain.ts isCornerstone). A price, not a
//     cut: it lowers what the trade is worth, and the gain bar does the rest
//   • league dues paid ahead (stage 28a, the user 2026-12-02: "we generally
//     have to pay for years that picks are traded from … which just isn't
//     worth it to me"): a pick more than a year out costs the owner who
//     gives it the dues of every season he would have to pay ahead, once a
//     season. Only his own picks count, never one he got from another team:
//     a 1st or 2nd in a league the user runs (duesPickSeasons; the user,
//     2026-12-03: the same rule Management reads who owes by), a pick of
//     any round in a league they don't (the user, 2026-12-04: "in leagues
//     i dont commish you need to pay for the year even if you trade a 4th
//     round pick"; LeagueDues.rounds). A price too, and on the
//     user's side only: stage 28a counted
//     the other owner's at half ("it deters some owners, not all"), and
//     stage 27b measured it on the user's own offers (owners said yes to 12
//     of 59 that asked for a pick that far out, 13.5% after the logging
//     correction against 7.5% for all offers; held out by owner the input
//     adds nothing either way), so `dues.otherShare` is 0
//   • the slot premium (stage 29, ../draftNight/slotWorth.ts; the user's 7.2
//     and V7): a pick of the class being drafted counts on the user's side
//     at up to 50% over the market's price when a player their board has
//     far above the market should still be there at it, and at up to 25%
//     under when the players the market likes there are low on their board.
//     A price, on the user's side only
//   • a piece too small next to its side's best piece to be more than padding,
//     or a whole trade too small to be more than a waiver-wire swap
//   • what the offer log says of this owner (stage 25, ./offerMemory.ts): a
//     piece he said he won't sell, a piece of the user's he said he doesn't
//     want, and, after a no over the price, anything for the same pieces
//     that isn't a better offer
// ============================================================

import {
  ACCEPT_MODEL, acceptChance, acceptSide, chanceOf, featuresFromSides, packageAt,
  type AcceptFacts, type AcceptModel, type AcceptPiece, type AcceptRead, type AcceptSide,
} from "../acceptance/acceptanceModel";
import type { DirectionPick } from "../direction/pickSlots";
import { seasonOver } from "../direction/teamDirection";
import { assetTiming } from "../priceTiming/priceTiming";
import { pickKeyOf, TARGET_START_CHANCE, type EngineAsset, type PlayerAsset, type SideRead, type TradeInput, type TradeRead, type ValueEngine } from "../valueEngine/engine";
import { AGE_MID } from "../../projections/nextSeason";
import { crunchBodies, cutLine, cutShift, rosterCutCost, CRUNCH_MIN_PACKAGE, type CutLine, type RosterCrunchRead } from "./rosterCuts";
import type { ModelPosition } from "../../projections/playerLayer";
import generatorJson from "./models/generator.json";
import {
  cornerstoneTopUp, gainContext, isCornerstone, otherProfile, ownProfile, sideGain, stanceValue, FLOOR_SHARE, RESALE_SHARE,
  type GainContext, type GainRead, type TimeProfile,
} from "./tradeGain";
import { WANTS_MODEL, liftedChance, type WantsLift } from "../owners/ownerWants";
import { PICK_DUES_ROUNDS } from "../money/dues";

export interface GeneratorModel {
  fitted: string;
  /** A piece under this market value is never offered or asked for. */
  minPiece: number;
  /** The bigger of the two packages is worth at least this much: under it a trade is a waiver-wire swap. */
  minPackage: number;
  /** Every piece of a side is worth at least this share of the side's best piece (anything smaller is padding). */
  padShare: number;
  /** He is never asked to come out further behind than this at owners' prices (seenEdge), as a share of the bigger
   *  package at the even exponent. Until stage C of the 2026-12-04 answers plan it was 14% on the market's prices, the
   *  25th percentile of this season's accepted offers (PRE_ANSWERS_MAX_BEHIND); since, 7%, a call from the user's
   *  answers: half his 18 "they're giving up way too much" came out 5% to 13% in the user's favour. */
  maxBehind: number;
  /** How far behind on the market the user may come out: `base`, and for a team with a real title shot `perTitlePoint`
   *  more per title point the trade adds, up to `cap`. */
  userBehind: { base: number; perTitlePoint: number; cap: number };
  /** An offer needs this share of a typical offer's chance, */
  minChanceShare: number;
  /** and one under the typical chance needs a gain in this top share of what passed. */
  topGainShare: number;
  /** Rank = chance^chancePower × gain. */
  chancePower: number;
  /** What a season of a player left outside a team's best lineup counts for (tradeGain.ts FLOOR_SHARE). */
  floorShare: number;
  /** The smallest gain worth an offer: this much, or this share of the bigger package. */
  minGain: number;
  minGainShare: number;
  /** The trade has to be worth at least this share of the bigger package to HIS team, read the way owners in his
   *  spot trade. */
  theirFloorShare: number;
  /** How much of a coming price move counts for the user's team (price timing, stage 27): a team pushing for this
   *  season trades for points first and a resale second; every other lane counts it in full (the user's answer on
   *  V4: flips on rebuilds, sometimes on contenders). */
  timingShare: { push: number; other: number };
  /** A team not pushing for this season never gets an aging player (lateVetWhy), as the best piece or as any other
   *  (the user's standing rule: a team that isn't contending never acquires an aging veteran; off when other
   *  owners' trades are read). Stage 24 checked the best piece only, and the first live board of stage 25 handed a
   *  rebuilding team a 28-year-old running back as the second piece. */
  lateVetRule: boolean;
  /** What letting a young cornerstone quarterback go costs the user's team when it isn't pushing, as a share of
   *  his read, on top of reading him as a pick is (the user's 12/01 answer on Fernando Mendoza: a rebuild's
   *  cornerstone, not for sale for picks). 0 = none (other owners' trades). A stance the user set on him takes its
   *  place. */
  cornerstonePremium: number;
  /** Young players as owners hold them (stage A of the 2026-12-04 answers plan, heldYoung): a player `maxAge` or
   *  younger whose price hasn't fallen `fall` or more in 30 days is read by every team at least as a pick of his
   *  price is (the cornerstone top-up, widened from first-round picks in their first two seasons), and at `premium`
   *  over his market price wherever the generator reads the market's edge (the lowball line and the user's own line:
   *  seenShare). `rule` off: neither, and only cornerstones get the top-up. `maxAge` and `fall` are calls from the
   *  answers, not fits. **`premium` is 0 since 2026-12-05** (it shipped at 0.15, a call): the user, "why does he
   *  count 15% above that seems extreme espeically since market price already kinda has age etc baked into the
   *  value", and the measure agreed. In 1,050 completed two-team trades since February 2026 (FantasyCalc's values
   *  that day, plain sums) an owner who gave a player 24 or under and got none back came out a middle 2.4% behind on
   *  the market (n 467; 0.8% ahead when he was the best piece given, n 320), and on the user's own 675 answered
   *  offers one asking for a young player got a yes 13.3% of the time against 15.2% for the rest. With it on, an
   *  offer that got a young player and gave none ran a middle 8.9% behind on the market, and an offer the user was
   *  sent that had him 5% ahead read "Counter" because it took Jordyn Tyson. The top-up in the gain, the
   *  lateForYoung cut and the hurt-rookie hold still guard a young player; the price lines no longer do. */
  youth: { rule: boolean; maxAge: number; premium: number; fall: number };
  /** The quarterback room, both teams' (stage B of the 2026-12-04 answers plan, qbRoomBreak), in a league that starts
   *  two quarterbacks (Superflex or 2QB) only. "Capable": among the league's `capableRank` most valuable rostered
   *  QBs; "a starter": among its `starterPerTeam` × teams most valuable (the user's "top 20ish") and not a rookie
   *  sitting this season. No offer leaves a
   *  team holding more capable QBs than it had once it holds `full`, unless every one past the second is elite (among
   *  the `eliteRank` most valuable) or cheap (market at most `cheap`); and none leaves a team under `starterPerTeam`
   *  starters and fewer than it had. `rule` off: neither. */
  qbRoom: { rule: boolean; capableRank: number; starterPerTeam: number; full: number; eliteRank: number; cheap: number };
  /** Late picks as owners price them (stage C of the 2026-12-04 answers plan, lateShare): a pick past the first half
   *  of the 2nd round counts at `back2` of its market price at owners' prices, a 3rd at `third`, a 4th or later at
   *  `fourth`; and no team gives a young player (heldYoung) for a return whose best piece is such a pick (the
   *  "lateForYoung" cut). `rule` off: neither. **The three shares are 1 since 2026-12-05** (they shipped at 0.7 /
   *  0.5 / 0.35, calls from the user's words). Measured on 862 completed two-team trades with a pick in them since
   *  February 2026, each side priced the engine's way (packageValue, k 1.45): with no markdown the two sides of a
   *  typical trade are 16.3% apart; with the shipped shares 19.7%; the shares that fit best are at or over 1 (back
   *  half of the 2nd 1.25, a 3rd 1.20, a 4th 1.05 on every late pick; as an add-on only 1.30 / 0.95 / 0.90). In
   *  plain sums an add-on 2nd counts 0.66, a 3rd 0.47 and a 4th 0.29, which is where the calls came from: but that
   *  is the package math's own best-piece weighting (it does the same to an add-on player), so the shares counted
   *  it twice. With them on the board gave a 3rd straight up for a 900 player (28% behind on the market) where a
   *  lone 3rd fetched players worth a third more than itself in real trades. The lateForYoung cut is unchanged. */
  latePick: { rule: boolean; back2: number; third: number; fourth: number };
  /** Picks the user's window has no use for (pastWindow; the user, 2026-12-04: "i want it harsh as to not see pick
   *  swaps or production swaps on picks past the projected window"). On the user's side such a pick they get (any
   *  pick for a team trying to win; one that drafts after the season a later window opens in for any other) counts
   *  at `share` of what it reads as (GainRead.window), and no offer brings one back as its best piece (the "farPick"
   *  cut). `rule` off: neither (other owners' trades). `share` is a call from his "essentially minimal value", not a
   *  fit. Picks the user gives are read as before. */
  window: { rule: boolean; share: number };
  /** A pick for a later pick (the user, 2026-12-05: "the trade finder has a little too many pick for pick moves
   *  especially like 2027 to 2029 picks"): in every league, no offer gives one of the user's picks and brings back a
   *  pick from a later draft (givesForLaterPick). Until then only a league with a rookie-only taxi squad had the rule
   *  (BoardInput.taxiRookies); measured that day on the user's 36 boards, 17 of 354 offers still had the shape, all
   *  in the other leagues. `rule` off: the taxi leagues only. A pick for a player, or for a pick of the same draft or
   *  an earlier one, is not touched. */
  laterPick?: { rule: boolean };
  /** A rookie the model can't judge yet (unseenRookie): taken in the first `maxPick` picks of the NFL draft, in his
   *  first season, with a line built on a short season (the engine's "short" flag: under 8 games) or no line at all.
   *  The Finder never offers one from the user's roster. The user, 2026-12-05, on Jeremiyah Love (pick 3, six games):
   *  "it is basing it on a what looks like really bad rookie season and probably saying hes going to be bad". Measured
   *  that day: the model has Love at 8.8 points a week next season where backs the market prices like him are at
   *  14.5, and held out (2022-2025) it ran 14 points a season low on rounds 1-2 after a 4 to 8 game rookie year
   *  (n 7). A wall on what the Finder builds, not on a trade the user names or is sent. `rule` off: none. */
  hurtRookie?: { rule: boolean; maxPick: number };
  /** Positional need, both teams' (stage D of the 2026-12-04 answers plan, unneededAt): no offer brings a team a
   *  player at one of `positions` when it already holds as many at least as valuable there (market) as the league
   *  starts at the position, unless one of that position goes back. The user's answers: Kyle Pitts offered to owners
   *  holding Trey McBride, or Brock Bowers and Colston Loveland ("they don't need TE"). `rule` off: none. */
  posNeed: { rule: boolean; positions: string[] };
  /** What an owner selling or tanking takes (stage E of the 2026-12-04 answers plan, sellerVetWhy): a team read as a
   *  likely seller or tanking (otherProfile's sellers) never gets a running back `rbAge` or older (a second contract,
   *  as any piece), nor a return whose best piece is a player `mainAge` or older. The user's answers: "They're
   *  tanking: they don't want second-contract running backs" and "wrong timeline" on Kyren Williams, Jonathan Taylor,
   *  Tyler Allgeier, Javonte Williams, Jordan Love, Trevor Lawrence and Khalil Shakir sent to Stuck teams that sell.
   *  The other owner's side only (the user's own is the aging-veteran rule). `rule` off: none. */
  sellerVet: { rule: boolean; rbAge: number; mainAge: number };
  /** League dues paid ahead: what a season of dues counts for in value (`perDollar` × the league's dues, `amount`
   *  when the league's aren't known), from how many seasons out a traded pick makes an owner pay (`fromYearsOut`: 2 =
   *  the season after next), and the share of it counted on the other owner's side (0 since stage 27b: measured on
   *  the user's offers, an owner asked for a far pick says yes as often as to anything else). The rest are calls. */
  dues: { perDollar: number; amount: number; fromYearsOut: number; otherShare: number };
  /** Dues ahead in a weak league (the user's answer "I'd have to pay years ahead, and this league grades D or worse",
   *  2026-12-05: "was supposed to be an automatic check"): in a league whose activity grade (everything on record,
   *  lib/helpers/owners/ownerBook.ts) is one of `grades`, no offer has the user pay a season of dues ahead
   *  (LeagueDues.weak). A league with no dues rule, or one too new to grade, has none. `rule` off: none. */
  duesWall: { rule: boolean; grades: string[] };
  /** Offers read in full per owner, and how many of them may ask for the same pieces. */
  perPartner: number;
  perAsk: number;
  /** Two- and three-piece sides are built from each roster's most valuable pieces. */
  pairPool: { give: number; ask: number };
  triplePool: number;
  /** On the board: offers to one owner, offers asking him for the same piece, offers giving the same piece, offers
   *  asking him for exactly the same pieces. A cap never counts against what the user asked the board for (the
   *  user, 2026-12-02): with one owner chosen there is no cap on offers to him or on how often a piece of his is
   *  asked for (each set of pieces asked still shows once, with its best offer); a piece every offer has to ask for
   *  or give isn't capped, and neither are offers asking for exactly the same pieces once one is named. */
  caps: { partner: number; asked: number; given: number; sameAsk: number };
  limit: number;
  /** Ranked offers kept behind the board (the next ones up when the user discards). */
  pool: number;
}

export const GENERATOR_MODEL = generatorJson as unknown as GeneratorModel;

/** The model with every rule written from the user's "Makes no sense" answers (the 2026-12-04 answers plan) turned
 *  off: the "before" of the offline checks (fit-generator.ts --before, finder-feedback-replay.ts). */
export function withoutAnswerRules(model: GeneratorModel): GeneratorModel {
  return {
    ...model, maxBehind: PRE_ANSWERS_MAX_BEHIND,
    youth: { ...model.youth, rule: false }, qbRoom: { ...model.qbRoom, rule: false }, latePick: { ...model.latePick, rule: false },
    posNeed: { ...model.posNeed, rule: false }, sellerVet: { ...model.sellerVet, rule: false },
    duesWall: { ...model.duesWall, rule: false },
  };
}

/** The lowball line before the answers plan: the 25th percentile of this season's accepted offers, on the market. */
export const PRE_ANSWERS_MAX_BEHIND = 0.14;

/** What one owner said he wants or has put up (site revamp R8, ../owners/ownerWants.ts), as the generator reads it. */
export interface BoardWants {
  /** A piece of the user's that fits something he asked for. */
  gives: (asset: EngineAsset) => boolean;
  /** A piece of his that he has put up (the trade block, a "will move" note). */
  asks: (asset: EngineAsset) => boolean;
  /** One offer's lift on the chance of a yes, with its reasons (null = none). */
  read: (give: readonly EngineAsset[], ask: readonly EngineAsset[]) => WantsLift | null;
}

export interface BoardOwner {
  /** Completed trades between him and the user, every league the two share (the owner book). */
  deals: number;
  /** How many of the 32 most valuable QBs he holds (null = not known). */
  capableQbs: number | null;
}

export interface BoardInput {
  engine: ValueEngine;
  myRosterId: number;
  rosters: readonly { roster_id: number | string; players?: readonly string[] | null }[];
  /** Every owned pick in the league (what the engine was built on). */
  picks: readonly DirectionPick[];
  owner: (rosterId: number) => BoardOwner;
  /** What an owner said he wants or has put up: an offer that gives him a piece he asked for, or asks for a piece he
   *  put up, gets a set lift on its chance of a yes (WANTS_MODEL), so it ranks higher. Nothing is cut or re-priced
   *  by it. Absent, or null for an owner = nothing noted. */
  wants?: (partnerRosterId: number) => BoardWants | null;
  /** A first- or second-year player: the model's value never pulls him under the market's. */
  young?: (id: string) => boolean;
  /** The user's stance on a piece as a price multiplier (1 = none). It counts on the user's side only: a piece got
   *  is worth that much more or less to him, a piece given costs him that much more or less (tradeGain.ts
   *  stanceValue). */
  shift?: (asset: EngineAsset) => number;
  /** The user's pieces that are never offered, by key (pieceKey): Want and the user's holds (stances.ts
   *  keptPlayers). A piece every offer has to give (`mustGive`) is offered all the same: the user named it. */
  keep?: ReadonlySet<string>;
  /** Players never asked for, from any roster: Avoid and the user's "lower than market" list (stances.ts lowPlayers). A piece
   *  every offer has to ask for (`mustGet`) is asked for all the same. */
  noAsk?: ReadonlySet<string>;
  /** His pieces that are not asked for now: he said he won't sell (a decline still on its timer), or the user set his
   *  hold on the player (holds.ts OwnerHold). */
  avoid?: (partnerRosterId: number, key: string) => boolean;
  /** The user's pieces that are not offered to this owner now (he said he doesn't want them). */
  avoidGive?: (partnerRosterId: number, key: string) => boolean;
  /** The package (at the even exponent) this owner already turned down for exactly these pieces of his, when he said
   *  the price was the reason: only a better offer for them is shown (PRICED_STEP over it). Null = none. */
  priced?: (partnerRosterId: number, askKeys: readonly string[]) => number | null;
  /** When this owner last turned down this offer but for the user's picks, the ones in it now being no better
   *  (offerMemory.ts `tweak`): such an offer isn't shown. Null = he didn't. */
  tweak?: (partnerRosterId: number, giveKeys: readonly string[], askKeys: readonly string[]) => number | null;
  /** The league's taxi squad takes rookies only (rookieOnlyTaxi): the user's picks are how it is filled, so no offer
   *  gives one of them for a pick from a later draft (the user on Dynasty26, 2026-12-04: without his four 2027 picks
   *  he fills the taxi a waiver claim a day; "zero upside to me trading away a 2027 pick for a 2029 pick"). A pick for
   *  a player, or for a pick of the same draft or an earlier one, is not touched. */
  taxiRookies?: boolean;
  /** Offers already out or lately sent (tradeFingerprint). */
  skip?: ReadonlySet<string>;
  /** Only these owners. */
  partners?: readonly number[];
  /** At most this many offers to an owner on the board, when under the model's cap (./sendPace.ts: an owner the user
   *  has sent offers to at a limit gets one). Absent or undefined for an owner: the model's cap. Like every cap, it
   *  doesn't count when the user chose that one owner. */
  partnerCap?: (rosterId: number) => number | undefined;
  /** Every offer gives / asks for these pieces (the Calculator's target mode). */
  mustGive?: readonly string[];
  mustGet?: readonly string[];
  /** Every offer gives the `mustGive` pieces and nothing else (who pays most for one piece). */
  exactGive?: boolean;
  /** Open roster spots (null = not known: no drop is counted). */
  openSpots?: (rosterId: number) => number | null;
  /** Each roster's Roster Crunch with its weight for the week (rosterCuts.ts; absent or null: today's spots only). */
  crunch?: (rosterId: number) => (RosterCrunchRead & { weight: number }) | null;
  /** One offer to follow through the first pass (tradeFingerprint): `TradeBoard.probe` says where it went (the
   *  why-not tool and the offline check). */
  probe?: string;
  /** How the user's team counts the seasons, when it isn't Direction's own read of it (the offline check reads other
   *  owners' trades the way owners in their spot trade). */
  profile?: TimeProfile;
  /** The league's rule on dues for traded picks (leagueDues; hooks/useBoardBase.ts reads the Management Hub's row).
   *  `perSeason`: what one season of dues paid ahead counts for, in value. `paid`: a season the user has already paid.
   *  Null = the league has no such rule; absent = no dues read at all (the offline checks, tests that pin a board). */
  dues?: LeagueDues | null;
  /** The slot premium: what a pick is worth to the user over (or under) the market's price, as a share of that price
   *  (0 = none; hooks/useBoardBase.ts reads the draft in the league, lib/helpers/draftNight). Players read 0. It
   *  counts on the user's side only. Absent = no draft read. */
  slot?: (asset: EngineAsset) => number;
  /** Every offer moves at least one of these pieces, either way (draft night: only trades for or of this class's
   *  picks). Absent = any offer. */
  moves?: (asset: EngineAsset) => boolean;
  /** The day prices are read on (UTC ms): with it, the coming two months' price moves count on the user's side
   *  (GainRead.timing). Absent = no timing read (the offline checks, and tests that pin a board). */
  at?: number;
  limit?: number;
  model?: GeneratorModel;
  acceptModel?: AcceptModel;
}

export interface LeagueDues {
  perSeason: number;
  paid?: (season: number) => boolean;
  /** An owner's own picks in rounds 1 to this make him pay (../money/dues.ts pickDuesRounds: a 1st or 2nd in a
   *  league the user runs, any round in one they don't). Absent: PICK_DUES_ROUNDS. */
  rounds?: number;
  /** The league grades low enough (GeneratorModel.duesWall) that the user pays no dues ahead in it: an offer that
   *  would have him pay a season ahead is cut (`duesWall`), not just priced. */
  weak?: boolean;
  /** The league's activity grade it was read with (null: too little to grade). */
  grade?: string | null;
}

/**
 * The seasons of dues an owner would have to pay ahead to give these picks (`pickSeasons`: duesPickSeasons, his own
 * picks in the rounds the league's rule reads): every season from `first` (the first one a traded pick makes him pay
 * for: the season after next) to the latest pick's, less the ones he has paid and the ones he must have paid already
 * because such a pick of his own from that season or a later one is on another roster.
 */
export function duesSeasons(pickSeasons: readonly number[], first: number, tradedThrough: number, paid?: (season: number) => boolean): number[] {
  const last = pickSeasons.reduce((m, s) => Math.max(m, s), 0);
  const out: number[] = [];
  for (let y = first; y <= last; y++) if (y > tradedThrough && !paid?.(y)) out.push(y);
  return out;
}

/**
 * The seasons of the picks in a side that make the roster giving them pay dues ahead: its own picks in rounds 1 to
 * `rounds` (LeagueDues.rounds), the same rule the Management screen reads who owes by (lib/helpers/money/dues.ts). In
 * a league the user runs that is a 1st or 2nd (the user, 2026-12-03: "make it when they traded a 1st and 2nd for
 * both") and a later round costs nothing; in one they don't, any round (the user, 2026-12-04). A pick acquired from
 * another team and traded on costs no dues in either. A kicker pick is nobody's own (startup draft plan S3).
 */
export function duesPickSeasons(assets: readonly EngineAsset[], rosterId: number, rounds: number = PICK_DUES_ROUNDS): number[] {
  return assets.flatMap((a) => (a.kind === "pick" && !a.kicker && a.round >= 1 && a.round <= rounds && Number(a.rosterId) === rosterId ? [a.season] : []));
}

/** The latest season one of this roster's own picks in rounds 1 to `rounds` sits on another roster (0: none). */
export function ownPicksTradedThrough(picks: readonly DirectionPick[], rosterId: number, rounds: number = PICK_DUES_ROUNDS): number {
  let out = 0;
  for (const p of picks) {
    const round = Number(p.round);
    if (!p.kicker && Number(p.roster_id) === rosterId && Number(p.owner_id) !== rosterId && round >= 1 && round <= rounds) out = Math.max(out, Number(p.season));
  }
  return out;
}

export type TradePurpose = "now" | "next" | "later" | "value" | "tank";
export const PURPOSE_LABEL: Readonly<Record<TradePurpose, string>> = {
  now: "Points this season",
  next: "Next season",
  later: "Later seasons",
  value: "Value",
  tank: "Fewer points now",
};

export interface BoardTrade {
  /** tradeFingerprint: the same offer reads the same key every time. */
  key: string;
  partnerRosterId: number;
  give: EngineAsset[];
  get: EngineAsset[];
  /** The trade as the engine and the Calculator take it (a = the user). */
  input: TradeInput;
  read: TradeRead;
  /** The chance he says yes (with the lift of `wants` on it), and the model's own full read of it (`accept.chance`
   *  is the model's number before any lift). */
  chance: number;
  accept: AcceptRead;
  /** What he said he wants or has put up that this offer meets, and the lift it put on the chance (null = none). */
  wants: WantsLift | null;
  facts: AcceptFacts;
  /** What the trade is worth to the user's team and to his. */
  gain: GainRead;
  theirs: GainRead;
  /** chance^chancePower × gain: the board's order. */
  score: number;
  /** The user's edge at owners' prices (seenEdge): what the lowball line and the user's own line read. */
  seenEdge: number;
  purpose: TradePurpose;
  /** "2 for 1": what the user gives for what the user gets. */
  shape: string;
  /** Under a typical offer's chance; shown for the size of its gain. */
  longShot: boolean;
}

export type RejectReason =
  | "lowball" | "userBehind" | "chance" | "gain" | "theirGain" | "senseless" | "lateVet" | "longShot" | "skipped" | "unread" | "small" | "priced"
  | "tweak" | "laterPick" | "farPick" | "qbRoom" | "lateForYoung" | "posNeed" | "sellerVet" | "duesWall";

/** After a decline over the price, the next offer for the same pieces has to be worth this much more to him. */
export const PRICED_STEP = 0.05;

export interface TradeBoard {
  /** The board, best first, at most `limit`. */
  trades: BoardTrade[];
  /** The ranked offers behind it. */
  pool: BoardTrade[];
  /** A typical offer's chance (what "about average" means on a card). */
  typicalChance: number;
  /** Where the probed offer went: a cut's name, "unread" (it passed the first pass but wasn't among the best read in
   *  full), "read" (it was read in full), or "not built" (a piece outside the pools, or a shape it doesn't build). */
  probe?: string;
  stats: {
    partners: number;
    /** Pairings looked at in the first pass, offers read in full, offers that passed every cut. */
    considered: number;
    read: number;
    passed: number;
    engineReads: number;
    rejected: Partial<Record<RejectReason, number>>;
  };
}

// ── Pieces and sides ─────────────────────────────────────────

export const pieceKey = (asset: EngineAsset): string => (asset.kind === "pick" ? `pick:${asset.key}` : asset.id);

/** The league's taxi squad takes rookies only: it has taxi spots and Sleeper's "Allow Non-Rookies For Taxi" is off
 *  (rosterCrunch.ts reads the setting the same way). */
export const rookieOnlyTaxi = (league: { settings?: { taxi_slots?: number | null; taxi_allow_vets?: number | null } | null } | null | undefined): boolean =>
  Number(league?.settings?.taxi_slots ?? 0) > 0 && league?.settings?.taxi_allow_vets !== 1;

/**
 * A team trying to win: pushing for this season, or built for the next one (the Build lane). To it no pick scores
 * points in time, whatever year it drafts in. From the user's first "Makes no sense" answers (2026-12-04, late): 10 of 20
 * were "I'm pushing: picks don't score points" or "Wrong timeline" on an offer that sent a starter for picks, in a
 * league pushing for 2026 (two young backs for a 2028 and a 2029 first) and in one built for 2027 (Trevor Lawrence
 * and a back for two 2027 firsts). The rule written earlier that day had left both alone: a team whose window is open now, and a
 * pick that drafts in the season a team is built for. He had said why the day before: "a pick also usually doesnt
 * hit for a contender for a few years its rare that a player pops off as a rookie". Not the Retool lane: no answer
 * came from one, and its own rule is to get younger.
 */
export const winsSoon = (direction: SideRead["direction"]): boolean => !!direction && (direction.lane === "push" || direction.lane === "build");

/** The window rule has something to say about this team's picks (pastWindow). */
export function windowApplies(engine: ValueEngine, direction: SideRead["direction"]): boolean {
  return !!direction && (winsSoon(direction) || (!direction.targetOpen && direction.targetYear > engine.season));
}

/**
 * A pick the team's window has no use for. A team trying to win (winsSoon): any pick. Any other team whose window
 * opens later and is in sight: a pick that drafts after the season it is built for (the user's first rule of 2026-12-04,
 * in his words on GeneratorModel.window and tradeGain.ts "window"), so a rebuild built for 2028 reads only 2029's
 * as past it ("if it looks like my window will open in 2028 then 2029 picks so hold a discount"). Never for a team
 * whose window isn't in sight (`targetOpen`, "2028 or later": "some of these rebuilds are 2-3 years off so those
 * should still show a 2029 pick from a hold the value standpoint"), nor for a Retool team.
 */
export function pastWindow(engine: ValueEngine, asset: EngineAsset, direction: SideRead["direction"]): boolean {
  if (asset.kind !== "pick" || !direction) return false;
  if (winsSoon(direction)) return true;
  return !direction.targetOpen && direction.targetYear > engine.season && asset.season > direction.targetYear;
}

/** The most valuable piece of a side on the market (null for an empty side). */
export const bestPiece = (assets: readonly EngineAsset[]): EngineAsset | null =>
  assets.reduce<EngineAsset | null>((best, a) => (!best || a.market > best.market ? a : best), null);

/** A rookie the model can't judge yet (GeneratorModel.hurtRookie): an early pick in his first season whose line is
 *  built on a short season, or who has none. */
export const unseenRookie = (asset: EngineAsset, rule: GeneratorModel["hurtRookie"]): asset is PlayerAsset =>
  !!rule?.rule && asset.kind === "player" && asset.yearsExp === 0 && asset.draftPick != null && asset.draftPick >= 1 && asset.draftPick <= rule.maxPick
  && asset.flags.some((f) => f.code === "short" || f.code === "noLine");

/** The pick-for-a-later-pick rule is on for this board: every league (GeneratorModel.laterPick), or a rookie-only
 *  taxi squad's with that rule off. */
export const laterPickRule = (model: Pick<GeneratorModel, "laterPick">, taxiRookies: boolean | undefined): boolean => !!model.laterPick?.rule || !!taxiRookies;

/** One of the picks given comes back as a pick from a later draft (laterPickRule). */
export function givesForLaterPick(gives: readonly EngineAsset[], gets: readonly EngineAsset[]): boolean {
  let first = Infinity, last = -Infinity;
  for (const a of gives) if (a.kind === "pick" && a.season < first) first = a.season;
  for (const a of gets) if (a.kind === "pick" && a.season > last) last = a.season;
  return last > first;
}

/** The same offer always reads the same key: the partner, what the user gives, what the user gets. */
export function tradeFingerprint(partnerRosterId: number, giveKeys: readonly string[], getKeys: readonly string[]): string {
  return `${partnerRosterId}|${[...giveKeys].sort().join(",")}|${[...getKeys].sort().join(",")}`;
}

interface Piece {
  key: string;
  asset: EngineAsset;
  market: number;
  /** The price owners pay for it (market × seenShare). */
  seen: number;
  /** Its part of a quarterback count (QbRoom.of; NO_QBS for anything but a capable QB, or with the rule off). */
  qb: QbCount;
  /** Price × the move expected over the next two months (0 with no date given). */
  timing: number;
  /** Price × the slot premium (0 for a player, and with no draft read). */
  slot: number;
  /** One of the pieces an offer has to move (BoardInput.moves). */
  moves: boolean;
  accept: AcceptPiece;
  playerId: string | null;
  pick: DirectionPick | null;
}

interface Side {
  pieces: Piece[];
  keys: string[];
  /** The package at the even exponent (the engine's) and as the acceptance model reads it. */
  even: number;
  /** The package at the even exponent at owners' prices (Piece.seen). */
  seen: number;
  /** The side's quarterbacks (QbCount). */
  qb: QbCount;
  assets: EngineAsset[];
  accept: AcceptSide;
  players: number;
  /** The pieces' coming price moves added up, as value. */
  timing: number;
  /** The pieces' slot premiums added up, as value. */
  slot: number;
  moves: boolean;
}

function sidesOf(pieces: readonly Piece[], max: 1 | 2 | 3, pairPool: number, triplePool: number, k: number, acceptK: number, padShare: number, must: readonly string[]): Side[] {
  // Most valuable first; a piece every offer has to carry leads, so it is inside every pool.
  const ordered = [...pieces].sort((a, b) => Number(must.includes(b.key)) - Number(must.includes(a.key)) || b.market - a.market || a.key.localeCompare(b.key));
  const out: Side[] = [];
  const push = (list: Piece[]) => {
    if (must.length > 0 && !must.every((key) => list.some((p) => p.key === key))) return;
    const best = list.reduce((m, p) => Math.max(m, p.market), 0);
    if (list.length > 1 && list.some((p) => p.market < padShare * best)) return;
    out.push({
      pieces: list, keys: list.map((p) => p.key),
      even: packageAt(list.map((p) => p.market), k),
      seen: packageAt(list.map((p) => p.seen), k),
      qb: list.reduce((sum, p) => addQbs(sum, p.qb), NO_QBS),
      assets: list.map((p) => p.asset),
      accept: acceptSide(list.map((p) => p.accept), acceptK),
      players: list.filter((p) => p.playerId != null).length,
      timing: list.reduce((s, p) => s + p.timing, 0),
      slot: list.reduce((s, p) => s + p.slot, 0),
      moves: list.some((p) => p.moves),
    });
  };
  for (const p of ordered) push([p]);
  if (max >= 2) {
    const pool = ordered.slice(0, pairPool);
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) push([pool[i], pool[j]]);
  }
  if (max >= 3) {
    const pool = ordered.slice(0, triplePool);
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) for (let l = j + 1; l < pool.length; l++) push([pool[i], pool[j], pool[l]]);
  }
  return out;
}

/** The first pass adds up each piece's worth one at a time, which is rough: his side is only cut there when it reads
 *  this far under the floor (as a share of the bigger package). The full read decides. */
const FIRST_PASS_SLACK = 0.1;

/** How a piece looks on a card: two picks of the same class, round and projected slot are the same piece to the eye. */
const lookOf = (asset: EngineAsset): string =>
  asset.kind === "pick" ? `pick:${asset.season}-${asset.round}-${asset.slot ? Math.round(asset.slot.slot) : "?"}` : asset.id;

/** An offer as it looks on a card: the same for two offers that differ only by a pick swapped for its twin. */
export const tradeLook = (partnerRosterId: number, give: readonly EngineAsset[], get: readonly EngineAsset[]): string =>
  `${partnerRosterId}|${give.map(lookOf).sort().join(",")}|${get.map(lookOf).sort().join(",")}`;

const quantile = (sorted: readonly number[], q: number): number =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))] : 0;

export function purposeOf(gain: GainRead, tank: boolean): TradePurpose {
  const parts: Array<[TradePurpose, number]> = [
    ["next", gain.seasons[1]], ["later", gain.seasons[2] + gain.later - gain.window], ["value", gain.resale + gain.timing + gain.slot],
  ];
  // "Fewer points now" only when fewer points are worth something to the team: one that is safely last in Max PF,
  // or too far from the next team down, gets nothing for them (the engine's race for the first pick), and an offer
  // whose worth is somewhere else isn't for that.
  if (!tank || gain.seasons[0] >= 1) parts.unshift([tank ? "tank" : "now", gain.seasons[0]]);
  parts.sort((a, b) => b[1] - a[1]);
  return parts[0][0];
}

/** What the trade does to a roster's cuts, today and at the Roster Crunch (rosterCuts.ts). */
function dropCostOf(engine: ValueEngine, input: Pick<BoardInput, "openSpots" | "crunch">, rosterId: number, side: SideRead): number {
  return rosterCutCost(engine, rosterId, side.gives, side.gets, input.openSpots?.(rosterId), input.crunch?.(rosterId));
}

/**
 * From these ages a player is out for a team built for a later season, starter or not. The user's words
 * (2026-12-01): "an older QB like Jalen Hurts is fine but older running backs I'm pretty much ruling out. I don't
 * want a QB like Stafford or Geno that's too old." Hurts was 28, Geno Smith 36 and Stafford 38, Josh Jacobs 28 and
 * David Montgomery 29. The user's first example of the rule (2026-06-05) was George Kittle at 32 ("if Kittle were
 * 25, fine"). The four numbers are this file's reading of those, not the user's: the fitted table alone still
 * handed a rebuilding team Travis Kelce at 37, because it is nearly flat by age for a top tight end.
 */
export const LATE_AGE: Readonly<Record<string, number>> = { QB: 33, RB: 27, WR: 29, TE: 29 };

/** Why a player is an aging veteran to a team built for a later season. */
export type LateVetWhy = "age" | "starter" | "backup";

/**
 * The aging-veteran rule for a team built for a later season (its target year is after the season in play):
 *
 *   age       at or past his position's age in LATE_AGE, starter or not
 *   starter   a starter today with under TARGET_START_CHANCE of still being one in the team's season (the fitted
 *             table, ../valueEngine/seasonsLeft.ts)
 *   backup    not a starter today, and under that chance. A young backup's own chance of becoming a starter is
 *             low too, so reading his own would cut every stash: he is read as kindly as a starter of his age
 *             instead. Except a quarterback who is a backup in the NFL (PlayerAsset.backup) from his position's
 *             middle age (AGE_MID): no stash, his own chance is read (the user, 2026-12-03, on Mason Rudolph and Drew
 *             Lock, backups past 30 asked for by a team built for later: "straight up zero sense"). A starter the
 *             fantasy cutoff leaves out for a thin line (Lamar Jackson, Jalen Hurts after missed games) is still
 *             read as a starter of his age: the user's 12/01 "an older QB like Jalen Hurts is fine"
 *
 * Null: he is fine for the team, or the engine can't say (no line for him).
 */
export function lateVetWhy(engine: ValueEngine, asset: EngineAsset, direction: SideRead["direction"]): LateVetWhy | null {
  if (asset.kind !== "player" || !direction || !(direction.targetYear > engine.season)) return null;
  if (asset.age != null && asset.age >= (LATE_AGE[asset.pos] ?? Infinity)) return "age";
  if (asset.tier == null) return null;
  const starter = asset.tier >= 1;
  const stash = !starter && !(asset.backup && asset.age != null && asset.age >= (AGE_MID[asset.pos as ModelPosition] ?? Infinity));
  const chance = engine.startChanceIn(asset.id, direction.targetYear, stash ? 1 : undefined);
  if (chance == null || chance >= TARGET_START_CHANCE) return null;
  return starter ? "starter" : "backup";
}

export const isLateVet = (engine: ValueEngine, asset: EngineAsset, direction: SideRead["direction"]): boolean =>
  lateVetWhy(engine, asset, direction) != null;

/** An owner read as selling or tanking: the same owners otherProfile reads with the seller's weights. */
export const sellingTeam = (direction: SideRead["direction"]): boolean =>
  !!direction && (direction.tanking || direction.tank || direction.likely === "seller");

/** Why a team selling or tanking wouldn't take this return (stage E of the 2026-12-04 answers plan; GeneratorModel
 *  sellerVet): "rb", a running back of `rbAge` or older in it (a second contract); "main", its best piece a player of
 *  `mainAge` or older. Null: fine, the team isn't selling, or the rule is off. `gets`: what comes to that team. */
export type SellerVetWhy = "rb" | "main";
export function sellerVetWhy(gets: readonly EngineAsset[], direction: SideRead["direction"], rule: GeneratorModel["sellerVet"]): SellerVetWhy | null {
  if (!rule?.rule || !sellingTeam(direction)) return null;
  if (gets.some((a) => a.kind === "player" && a.pos === "RB" && a.age != null && a.age >= rule.rbAge)) return "rb";
  const main = bestPiece(gets);
  if (main?.kind === "player" && main.age != null && main.age >= rule.mainAge) return "main";
  return null;
}

/** How many of the league's starting slots take only this position. */
export const slotsAt = (slots: readonly string[], pos: string): number => slots.filter((s) => s === pos).length;

/** How many players a roster holds at a position worth at least `market` (the positional need rule's "as good"). */
export function heldAtLeast(engine: ValueEngine, rosterId: number, pos: string, market: number, leaving?: ReadonlySet<string>): number {
  let n = 0;
  for (const id of engine.team(rosterId)?.players ?? []) {
    if (leaving?.has(id)) continue;
    const p = engine.player(id);
    if (p && p.pos === pos && p.market >= market) n++;
  }
  return n;
}

/**
 * The positional need rule (stage D of the 2026-12-04 answers plan; GeneratorModel posNeed): the first player coming
 * to a team at a ruled position where the team, after the trade, still holds as many at least as valuable as the
 * league starts there. One of that position going back only counts when he is worth at least as much (Pitts for Eli
 * Raridon and a 2nd leaves Trey McBride's owner set). Null: every one is needed, or the rule is off. `gets` comes to
 * the team, `gives` leaves it.
 */
export function unneededAt(engine: ValueEngine, rosterId: number, gets: readonly EngineAsset[], gives: readonly EngineAsset[], rule: GeneratorModel["posNeed"]): PlayerAsset | null {
  if (!rule?.rule) return null;
  const leaving = new Set(gives.flatMap((g) => (g.kind === "player" ? [g.id] : [])));
  for (const a of gets) {
    if (a.kind !== "player" || !rule.positions.includes(a.pos)) continue;
    const n = slotsAt(engine.slots, a.pos);
    if (n > 0 && heldAtLeast(engine, rosterId, a.pos, a.market, leaving) >= n) return a;
  }
  return null;
}

// ── How owners price a piece, next to the market ────────────

/**
 * A young player as owners hold him (stage A of the 2026-12-04 answers plan): `youth.maxAge` or younger, and his price
 * not down `youth.fall` or more over the last 30 days. From the user's first 50 "Makes no sense" answers: in 12 of the
 * 14 "giving up way too much" the youngest player the user gave was 22 or 23 (Malachi Fields, Eli Raridon, Denzel
 * Boston, Antonio Williams, Quinshon Judkins), at an even market edge, 7 of them for a pick; and about half the
 * "they're giving up way too much" asked an owner for a player of 21 to 24 at the market's price (Jeremiyah Love,
 * Carnell Tate, Kenyon Sadiq, Ashton Jeanty, Tyler Warren). The user: "why am i trading a 22 year old wr when i am
 * rebuilding". A player falling on the market is read like anyone else: the user, 2026-12-04, "unless the young
 * player is on a true decline of value trend". No trend read (null) counts as not falling.
 */
export function heldYoung(asset: EngineAsset, youth: GeneratorModel["youth"]): boolean {
  return youngShare(asset, youth) === 1;
}

/** How much of the youth premium a player carries: all of it when held young (heldYoung), half a year past
 *  `youth.maxAge` (so a 25-year-old given for a 24-year-old doesn't read as a bargain: the first replay of the
 *  answers had C.J. Stroud at 25 for Cam Ward at 24 reading in the user's favour), none from there or when falling. */
export function youngShare(asset: EngineAsset, youth: GeneratorModel["youth"]): number {
  if (!youth.rule || asset.kind !== "player" || asset.age == null || asset.age > youth.maxAge + 1) return 0;
  if (asset.trend != null && asset.trend <= -youth.fall) return 0;
  return asset.age <= youth.maxAge ? 1 : 0.5;
}

/**
 * A late pick's price at owners' prices, as a share of the market's (stage C of the 2026-12-04 answers plan). The
 * user, 2026-12-04: "once your past like the top 6 picks in the 2nd round people start to really devalue draftpicks
 * even tho the market value says different its just a perception". A 1st, and a 2nd in the first half of the round
 * (the top 6 of 12), count in full; the rest of the 2nd at `back2`, a 3rd at `third`, a 4th or later at `fourth`.
 * A pick's place is read over its slot range as the engine prices it (a quarter at each end, half at the middle);
 * with no slot read, over every place in the round alike. `teams`: the league's size (half of it is the first half
 * of a round).
 */
export function lateShare(asset: EngineAsset, late: GeneratorModel["latePick"], teams: number): number {
  if (!late.rule || asset.kind !== "pick") return 1;
  if (asset.round >= 4) return late.fourth;
  if (asset.round === 3) return late.third;
  if (asset.round !== 2) return 1;
  const at = (place: number) => (place <= teams / 2 ? 1 : late.back2);
  if (asset.slot) return 0.25 * at(asset.slot.lo) + 0.5 * at(asset.slot.slot) + 0.25 * at(asset.slot.hi);
  let sum = 0;
  for (let place = 1; place <= teams; place++) sum += at(place);
  return sum / Math.max(1, teams);
}

/** A pick owners don't take for a young player (lateForYoung): a 3rd or later, or a 2nd expected past the first half
 *  of the round. A 2nd with no slot read isn't one (it is as likely early as late). */
export function isLatePick(asset: EngineAsset, teams: number): boolean {
  if (asset.kind !== "pick") return false;
  if (asset.round >= 3) return true;
  return asset.round === 2 && !!asset.slot && asset.slot.slot > teams / 2;
}

/**
 * A young player given for a late pick (stage C): the side that gives a young player (heldYoung: not falling on the
 * market) gets back a late pick as its best piece. The user, 2026-12-04: "guys dont usually trade younger players etc
 * for back half second round picks and worse unless the young player is on a true decline of value trend".
 */
export function lateForYoung(gives: readonly EngineAsset[], gets: readonly EngineAsset[], model: GeneratorModel, teams: number): boolean {
  if (!model.latePick.rule || !gives.some((a) => heldYoung(a, model.youth))) return false;
  const main = bestPiece(gets);
  return !!main && isLatePick(main, teams);
}

/**
 * What owners pay for a piece as a share of the market's price: a young player at up to `youth.premium` over it
 * (youngShare), a late pick under it (lateShare), and anything else at the market's. The lowball line and the user's
 * own line read the edge at these prices (the user, 2026-12-04: "SOme of stage C for the record is just the
 * perception of the players i guess vs the true perception of picks"). Nothing else does: the acceptance model was
 * fitted on the market's prices, and the gain reads use. `teams`: the league's size (12 when not known).
 */
export function seenShare(asset: EngineAsset, model: GeneratorModel, teams = 12): number {
  return (1 + model.youth.premium * youngShare(asset, model.youth)) * lateShare(asset, model.latePick, teams);
}

/** Whether owners' prices differ from the market's anywhere (a premium on young players, a markdown on late picks).
 *  Since 2026-12-05 neither is set: the two edge lines read the market's own prices, best piece weighted. */
export const ownersPricesDiffer = (model: Pick<GeneratorModel, "youth" | "latePick"> = GENERATOR_MODEL): boolean =>
  (model.youth.rule && model.youth.premium > 0) || (model.latePick.rule && (model.latePick.back2 < 1 || model.latePick.third < 1 || model.latePick.fourth < 1));

// ── The quarterback room ─────────────────────────────────────

/** Quarterbacks on one side of a trade, or on a roster: capable ones, starters, and capable ones that are elite or
 *  cheap (the only kind a team with two may add as a third). */
export interface QbCount { capable: number; starters: number; okThird: number }
export const NO_QBS: QbCount = { capable: 0, starters: 0, okThird: 0 };

export interface QbRoom {
  /** One piece's part of a count (NO_QBS for anything but a capable quarterback). */
  of: (asset: EngineAsset) => QbCount;
  /** A roster's quarterbacks as it stands. */
  roster: (rosterId: number) => QbCount;
  /** The market prices the three lines sit at: the last capable QB, the last starter, the last elite one. */
  cuts: { capable: number; starter: number; elite: number };
  teams: number;
}

const addQbs = (a: QbCount, b: QbCount): QbCount => ({ capable: a.capable + b.capable, starters: a.starters + b.starters, okThird: a.okThird + b.okThird });
export const qbCountOf = (room: QbRoom, assets: readonly EngineAsset[]): QbCount => assets.reduce((sum, a) => addQbs(sum, room.of(a)), NO_QBS);

/**
 * The league's quarterbacks ranked by market price, from its rosters (stage B of the 2026-12-04 answers plan). Null
 * when the rule is off or the league starts one quarterback (all of the user's leagues are Superflex or 2QB, so a
 * one-QB league is never read).
 */
export function qbRoomOf(engine: ValueEngine, rosters: BoardInput["rosters"], model: GeneratorModel): QbRoom | null {
  const rule = model.qbRoom;
  if (!rule.rule) return null;
  const twoQb = engine.slots.filter((slot) => slot === "QB" || slot === "SUPER_FLEX").length >= 2;
  if (!twoQb || rosters.length === 0) return null;
  const prices: number[] = [];
  for (const r of rosters) for (const id of r.players ?? []) { const a = engine.player(id); if (a?.pos === "QB" && a.market > 0) prices.push(a.market); }
  prices.sort((x, y) => y - x);
  const at = (rank: number) => (prices.length >= rank ? prices[rank - 1] : 0);
  const teams = rosters.length;
  const cuts = { capable: at(rule.capableRank), starter: at(rule.starterPerTeam * teams), elite: at(rule.eliteRank) };
  const of = (asset: EngineAsset): QbCount => {
    if (asset.kind !== "player" || asset.pos !== "QB" || !(asset.market > 0) || asset.market < cuts.capable) return NO_QBS;
    // A starter is priced like one and isn't a rookie sitting this season: the replay's first run counted Fernando
    // Mendoza (a first-year QB the model doesn't read as a starter), and the user's own count of "top 20ish" QBs left
    // him out. A veteran the model reads under the starter line (tier 0: Lamar Jackson after missed games, Baker
    // Mayfield) still counts: that read is a thin fantasy line, not his job.
    const sitting = asset.yearsExp === 0 && asset.tier !== 1 && asset.tier !== 2;
    return { capable: 1, starters: asset.market >= cuts.starter && !sitting ? 1 : 0, okThird: asset.market >= cuts.elite || asset.market <= rule.cheap ? 1 : 0 };
  };
  const counts = new Map<number, QbCount>();
  const roster = (rosterId: number): QbCount => {
    let hit = counts.get(rosterId);
    if (!hit) {
      hit = qbCountOf({ of, roster: () => NO_QBS, cuts, teams }, (engine.team(rosterId)?.players ?? []).map((id) => engine.player(id)).filter((a): a is PlayerAsset => !!a));
      counts.set(rosterId, hit);
    }
    return hit;
  };
  return { of, roster, cuts, teams };
}

export type QbRoomWhy = "full" | "third" | "short";

/**
 * What a trade does to one team's quarterback room, by the user's standing rule (2026-11-04: "3 capable QBs = add
 * none unless one goes back; 2 = only a super elite one or a cheap starter") and the first "Makes no sense" answers
 * (2026-12-04: 4 "I have too many QBs already" on a Build team handed Bryce Young and Tyler Shough, or Justin Herbert;
 * 5 "this leaves me with one top-20ish QB, and this is Superflex" on a rebuild sending C.J. Stroud away; 2 "they're
 * pushing and this leaves them weak at QB"). `before`: the roster's count; `out` / `inn`: the sides it gives and gets.
 *
 *   full    it already holds `full` capable QBs and ends with more
 *   third   it ends with `full` or more, more than it had, and not every one past the second it adds is elite or cheap
 *   short   it ends with fewer than `starterPerTeam` starters, and fewer than it had
 *
 * Null: the room is fine. A swap that keeps the counts is always fine.
 */
export function qbRoomBreak(before: QbCount, out: QbCount, inn: QbCount, rule: GeneratorModel["qbRoom"]): QbRoomWhy | null {
  const capable = before.capable - out.capable + inn.capable;
  const starters = before.starters - out.starters + inn.starters;
  if (starters < rule.starterPerTeam && starters < before.starters) return "short";
  if (capable > before.capable && capable >= rule.full) {
    if (before.capable >= rule.full) return "full";
    // Only the ones past the second need to be elite or cheap.
    if (inn.okThird < capable - (rule.full - 1)) return "third";
  }
  return null;
}

/** The user's edge on a trade at owners' prices (seenShare), best piece weighted at the engine's exponent. */
export function seenEdge(gives: readonly EngineAsset[], gets: readonly EngineAsset[], model: GeneratorModel, k: number, teams = 12): number {
  const at = (assets: readonly EngineAsset[]) => packageAt(assets.map((a) => a.market * seenShare(a, model, teams)), k);
  const out = at(gives), back = at(gets);
  return (back - out) / Math.max(out, back, 1);
}

// ── The resale floor, and each piece by itself ───────────────

/**
 * What letting cornerstone quarterbacks go costs the user's team, as value: `share` of each one's read. A stance
 * the user set on a player (Want, Avoid, Lower than market, a hold) is his own word on him and takes this rule's place.
 */
export function cornerstonePremium(assets: readonly EngineAsset[], ctx: GainContext, share: number, shift?: (asset: EngineAsset) => number): number {
  let out = 0;
  for (const a of assets) {
    if (!isCornerstone(a) || a.pos !== "QB") continue;
    if (shift && shift(a) !== 1) continue;
    out += share * ctx.worthOf(a);
  }
  return out;
}

type PieceMove = { players: string[]; picks: DirectionPick[] };
const NO_MOVE: PieceMove = { players: [], picks: [] };

const rosterAfter = (engine: ValueEngine, rosterId: number, gives: readonly string[], gets: readonly string[]): string[] => {
  const out = new Set(gives);
  const before = engine.team(rosterId)?.players ?? [];
  return [...before.filter((id) => !out.has(id)), ...gets.filter((id) => !before.includes(id))];
};

/** The resale floor's part of a trade, for each side: what its spare players count for after, less before. */
export function tradeFit(
  engine: ValueEngine, ctx: GainContext, trade: TradeInput, pa: TimeProfile, pb: TimeProfile, floorShare: number = FLOOR_SHARE
): { a: number; b: number } {
  const side = (rosterId: number, profile: TimeProfile, gives: readonly string[], gets: readonly string[]): number => {
    if (gives.length === 0 && gets.length === 0) return 0;
    return ctx.spareOf(rosterAfter(engine, rosterId, gives, gets), profile, floorShare) - ctx.spareOf(engine.team(rosterId)?.players ?? [], profile, floorShare);
  };
  return { a: side(trade.a.rosterId, pa, trade.a.players, trade.b.players), b: side(trade.b.rosterId, pb, trade.b.players, trade.a.players) };
}

/** One piece moved by itself between two teams (`fromA`: a gives it): what that is worth to each, the floor counted. */
function pieceWorth(
  engine: ValueEngine, ctx: GainContext, a: number, b: number, pa: TimeProfile, pb: TimeProfile, move: PieceMove, fromA: boolean, floorShare: number
): { a: number; b: number } {
  const trade: TradeInput = { a: { rosterId: a, ...(fromA ? move : NO_MOVE) }, b: { rosterId: b, ...(fromA ? NO_MOVE : move) } };
  const read = engine.readTrade(trade);
  if (!read) return { a: 0, b: 0 };
  const ga = sideGain(read.a, pa, ctx), gb = sideGain(read.b, pb, ctx);
  const fit = tradeFit(engine, ctx, trade, pa, pb, floorShare);
  return { a: ga.lineup + ga.later + fit.a, b: gb.lineup + gb.later + fit.b };
}

// ── The run ──────────────────────────────────────────────────

/** givesForLaterPick on two sides as the board holds them. */
function laterPick(give: Side, ask: Side): boolean {
  let first = Infinity, last = -Infinity;
  for (const p of give.pieces) if (p.asset.kind === "pick" && p.asset.season < first) first = p.asset.season;
  if (first === Infinity) return false;
  for (const p of ask.pieces) if (p.asset.kind === "pick" && p.asset.season > last) last = p.asset.season;
  return last > first;
}

/** `edge`: the user's edge at owners' prices (seenEdge). */
interface Candidate { give: Side; ask: Side; chance: number; score: number; key: string; edge: number }
interface Scored { partnerRosterId: number; give: Side; ask: Side; read: TradeRead; chance: number; gain: GainRead; theirs: GainRead; score: number; key: string; edge: number }

export interface BoardRun {
  /** The owners to read, in roster order. */
  partners: number[];
  /** Read one owner (the screen yields between owners so a phone stays responsive). */
  runPartner: (rosterId: number) => void;
  /** Rank what has been read so far. */
  result: () => TradeBoard;
}

export function startTradeBoard(input: BoardInput): BoardRun {
  const model = input.model ?? GENERATOR_MODEL;
  const acceptModel = input.acceptModel ?? ACCEPT_MODEL;
  const { engine, myRosterId } = input;
  const ctx: GainContext = gainContext(engine, { young: input.young });
  const me = engine.team(myRosterId);
  const myProfile = input.profile ?? ownProfile(me?.direction ?? null);
  // The user's stance on a side's pieces, as value (0 with none set).
  const stances = new Map<Side, number>();
  const stanceOf = (side: Side): number => {
    if (!input.shift) return 0;
    let hit = stances.get(side);
    if (hit == null) { hit = stanceValue(side.pieces.map((p) => p.asset), ctx, input.shift); stances.set(side, hit); }
    return hit;
  };
  const pushing = me?.direction?.lane === "push";
  // Picks past the user's window: marked down on the user's side, and never the best piece coming back.
  const myDirection = me?.direction ?? null;
  const windowRule = model.window.rule && windowApplies(engine, myDirection);
  const laterRule = laterPickRule(model, input.taxiRookies);
  // Letting a cornerstone quarterback go: what it costs a team that isn't pushing, by side (0 with none in it).
  const premiums = new Map<Side, number>();
  const premiumOf = (side: Side): number => {
    if (pushing || !(model.cornerstonePremium > 0)) return 0;
    let hit = premiums.get(side);
    if (hit == null) { hit = cornerstonePremium(side.pieces.map((p) => p.asset), ctx, model.cornerstonePremium, input.shift); premiums.set(side, hit); }
    return hit;
  };
  // League dues paid ahead: what giving a side's picks costs its owner, in value (0 with no rule read).
  const duesFirst = engine.season + model.dues.fromYearsOut;
  const tradedThrough = new Map<number, number>();
  const duesCache = new Map<Side, number>();
  const duesOf = (side: Side, rosterId: number): number => {
    if (!input.dues || !(input.dues.perSeason > 0)) return 0;
    let hit = duesCache.get(side);
    if (hit == null) {
      const seasons = duesPickSeasons(side.pieces.map((p) => p.asset), rosterId, input.dues.rounds);
      let through = tradedThrough.get(rosterId);
      if (through == null) { through = ownPicksTradedThrough(input.picks, rosterId, input.dues.rounds); tradedThrough.set(rosterId, through); }
      const mine = rosterId === myRosterId;
      hit = duesSeasons(seasons, duesFirst, through, mine ? input.dues.paid : undefined).length * input.dues.perSeason * (mine ? 1 : model.dues.otherShare);
      duesCache.set(side, hit);
    }
    return hit;
  };
  // Price timing: what each piece's price is expected to do over the next two months, as value, at the lane's share.
  const teams = input.rosters.length;
  const timingShare = input.at == null ? 0 : pushing ? model.timingShare.push : model.timingShare.other;
  const timingOf = (asset: EngineAsset): number => (timingShare === 0 ? 0 : asset.market * assetTiming(asset, input.at!, teams).change);
  // The slot premium: what a pick is worth to the user over the market's price, as value (0 with no draft read).
  const slotOf = (asset: EngineAsset): number => (input.slot ? asset.market * (input.slot(asset) || 0) : 0);
  const movesOf = (asset: EngineAsset): boolean => !!input.moves?.(asset);
  const k = engine.k;
  const base = acceptModel.base.rate;
  const minChance = model.minChanceShare * base;
  const scoreOf = (chance: number, gain: number) => Math.pow(chance, model.chancePower) * gain;
  const stats: TradeBoard["stats"] = { partners: 0, considered: 0, read: 0, passed: 0, engineReads: 0, rejected: {} };
  const reject = (why: RejectReason, n = 1) => { stats.rejected[why] = (stats.rejected[why] ?? 0) + n; };

  // The quarterback room, both teams' (null in a one-QB league or with the rule off).
  const qbRoom = qbRoomOf(engine, input.rosters, model);
  const owned = new Map<number, DirectionPick[]>();
  for (const p of input.picks) {
    const id = Number(p.owner_id);
    if (!owned.has(id)) owned.set(id, []);
    owned.get(id)!.push(p);
  }
  const piecesOf = (rosterId: number): Piece[] => {
    const out: Piece[] = [];
    for (const id of engine.team(rosterId)?.players ?? []) {
      const asset = engine.player(id);
      if (!asset || asset.market < model.minPiece) continue;
      out.push({ key: asset.id, asset, market: asset.market, seen: asset.market * seenShare(asset, model, teams), qb: qbRoom ? qbRoom.of(asset) : NO_QBS, timing: timingOf(asset), slot: 0, moves: movesOf(asset), accept: { value: asset.market, pick: false, position: asset.pos }, playerId: id, pick: null });
    }
    for (const p of owned.get(rosterId) ?? []) {
      const asset = engine.pick(p);
      if (asset.market < model.minPiece) continue;
      out.push({ key: pieceKey(asset), asset, market: asset.market, seen: asset.market * seenShare(asset, model, teams), qb: NO_QBS, timing: timingOf(asset), slot: slotOf(asset), moves: movesOf(asset), accept: { value: asset.market, pick: true, position: null }, playerId: null, pick: p });
    }
    return out;
  };
  const sideInput = (rosterId: number, pieces: readonly Piece[]) => ({
    rosterId,
    players: pieces.filter((p) => p.playerId != null).map((p) => p.playerId!),
    picks: pieces.filter((p) => p.pick != null).map((p) => p.pick!),
  });

  const mustGive = input.mustGive ?? [];
  const mustGet = input.mustGet ?? [];
  // Leaving the league with the season all but over for the team: nothing is worth trading for, so nothing is built.
  // A rookie the model can't judge yet isn't offered either, unless the user named him.
  const mine = me && !seasonOver(me.direction)
    ? piecesOf(myRosterId).filter((p) => (!input.keep?.has(p.key) && !unseenRookie(p.asset, model.hurtRookie)) || mustGive.includes(p.key))
    : [];
  const giveSides = sidesOf(mine, 3, model.pairPool.give, model.triplePool, k, acceptModel.k, model.padShare, mustGive)
    .filter((side) => !input.exactGive || side.keys.length === mustGive.length);
  const scored: Scored[] = [];
  let probe: string | undefined = input.probe ? "not built" : undefined;

  const partners = input.rosters.map((r) => Number(r.roster_id))
    .filter((id) => id !== myRosterId && (!input.partners || input.partners.includes(id)))
    .sort((a, b) => a - b);

  const runPartner = (partnerId: number): void => {
    const him = engine.team(partnerId);
    if (!me || !him || giveSides.length === 0) return;
    // What this owner said he doesn't want is not offered to him again while the timer runs.
    const unwanted = input.avoidGive ? new Set(mine.filter((p) => input.avoidGive!(partnerId, p.key)).map((p) => p.key)) : null;
    const offerSides = unwanted && unwanted.size > 0 ? giveSides.filter((side) => !side.keys.some((key) => unwanted.has(key))) : giveSides;
    if (offerSides.length === 0) return;
    stats.partners++;
    const hisProfile: TimeProfile = otherProfile(him.direction);
    const lateRule = model.lateVetRule && !pushing;
    const his = piecesOf(partnerId).filter((p) => {
      if (input.avoid?.(partnerId, p.key)) return false;
      if (input.noAsk?.has(p.key) && !mustGet.includes(p.key)) return false;
      // A team that isn't pushing never asks for an aging starter, as the main piece or beside one.
      if (lateRule && isLateVet(engine, p.asset, me.direction)) return false;
      return true;
    });
    const askSides = sidesOf(his, 2, model.pairPool.ask, 0, k, acceptModel.k, model.padShare, mustGet);
    if (askSides.length === 0) return;
    const owner = input.owner(partnerId);
    // What he asked for and what he put up: the lift on an offer that meets either (one set lookup a candidate).
    const wants = input.wants?.(partnerId) ?? null;
    const wantedKeys = wants ? new Set(mine.filter((p) => wants.gives(p.asset)).map((p) => p.key)) : null;
    const blockKeys = wants ? new Set(his.filter((p) => wants.asks(p.asset)).map((p) => p.key)) : null;
    const liftOf = (give: Side, ask: Side): number =>
      (wantedKeys && wantedKeys.size > 0 && give.keys.some((key) => wantedKeys.has(key)) ? WANTS_MODEL.askLift : 1)
      * (blockKeys && blockKeys.size > 0 && ask.keys.some((key) => blockKeys.has(key)) ? WANTS_MODEL.blockLift : 1);

    // Each piece's worth to each team, moved by itself: one engine read a piece gives both teams' side of it.
    const single = (p: Piece, fromMe: boolean): { a: number; b: number } => {
      stats.engineReads++;
      const move = sideInput(0, [p]);
      return pieceWorth(engine, ctx, myRosterId, partnerId, myProfile, hisProfile, { players: move.players, picks: move.picks }, fromMe, model.floorShare);
    };
    // `ka` / `kb`: a young cornerstone's or a held young player's top-up to the user's read of him and to this
    // owner's (0 for anyone else).
    type Worth = { a: number; b: number; ka: number; kb: number };
    const worth = new Map<string, Worth>();
    const withKeep = (p: Piece, w: { a: number; b: number }, fromMe: boolean): Worth => {
      const young = heldYoung(p.asset, model.youth);
      return {
        ...w,
        ka: cornerstoneTopUp(p.asset, fromMe ? -w.a : w.a, myProfile, ctx, young),
        kb: cornerstoneTopUp(p.asset, fromMe ? w.b : -w.b, hisProfile, ctx, young),
      };
    };
    for (const p of new Set(offerSides.flatMap((side) => side.pieces))) worth.set(p.key, withKeep(p, single(p, true), true));
    for (const p of his) worth.set(p.key, withKeep(p, single(p, false), false));
    // A side added up from its pieces, one at a time: what moving it is worth to each team.
    const sums = new Map<Side, Worth>();
    const sumOf = (side: Side): Worth => {
      let hit = sums.get(side);
      if (hit) return hit;
      hit = { a: 0, b: 0, ka: 0, kb: 0 };
      for (const p of side.pieces) { const w = worth.get(p.key); if (w) { hit.a += w.a; hit.b += w.b; hit.ka += w.ka; hit.kb += w.kb; } }
      sums.set(side, hit);
      return hit;
    };
    // The cornerstones in a trade, on each team's side: the top-up for the ones it gets less the ones it gives, and
    // for the user what letting a cornerstone quarterback go costs.
    const keepMine = (give: Side, ask: Side): number => sumOf(ask).ka - sumOf(give).ka - premiumOf(give);
    const keepHis = (give: Side, ask: Side): number => sumOf(give).kb - sumOf(ask).kb;
    // What the past-window picks of an ask are marked down by (their read to the user's team and the market's half,
    // less the share that still counts), and whether one is the ask's best piece.
    const windows = new Map<Side, { cost: number; main: boolean }>();
    const windowOf = (ask: Side): { cost: number; main: boolean } => {
      let hit = windows.get(ask);
      if (hit) return hit;
      let cost = 0, best: Piece | null = null;
      for (const p of ask.pieces) {
        if (!best || p.market > best.market) best = p;
        if (pastWindow(engine, p.asset, myDirection)) cost += (1 - model.window.share) * (Math.max(0, worth.get(p.key)?.a ?? 0) + RESALE_SHARE * p.market);
      }
      hit = { cost, main: !!best && pastWindow(engine, best.asset, myDirection) };
      windows.set(ask, hit);
      return hit;
    };

    // Pass 1. The Roster Crunch read quickly (rosterCuts.ts cutShift): bodies in less bodies out against each cut line.
    const myLine = cutLine(engine, myRosterId, input.crunch?.(myRosterId)), hisLine = cutLine(engine, partnerId, input.crunch?.(partnerId));
    const bodiesOf = (side: Side, line: CutLine | null) => (line ? crunchBodies(side.pieces.map((p) => p.asset), line.draftSeason) : 0);
    const loose = Math.max(model.userBehind.base, pushing ? model.userBehind.cap : 0);
    const myQbs = qbRoom?.roster(myRosterId) ?? null, hisQbs = qbRoom?.roster(partnerId) ?? null;
    // Positional need, both teams': how many the receiving team holds at a ruled position at least as good as a piece,
    // over what the league starts there (-1: not a ruled piece). Unneeded while that stays at 0 or more once the
    // players at least as good going back are taken off.
    const spare = new Map<string, number>();
    const spareFor = (p: Piece, rosterId: number): number => {
      if (!model.posNeed?.rule || p.asset.kind !== "player" || !model.posNeed.positions.includes(p.asset.pos)) return -1;
      const key = `${rosterId}|${p.key}`;
      let hit = spare.get(key);
      if (hit == null) {
        const n = slotsAt(engine.slots, p.asset.pos);
        hit = n > 0 ? heldAtLeast(engine, rosterId, p.asset.pos, p.asset.market) - n : -1;
        spare.set(key, hit);
      }
      return hit;
    };
    const unneeded = (into: Side, back: Side, rosterId: number) => into.pieces.some((p) => {
      const over = spareFor(p, rosterId);
      if (over < 0) return false;
      const pos = (p.asset as PlayerAsset).pos;
      return over - back.pieces.filter((q) => q.asset.kind === "player" && q.asset.pos === pos && q.market >= p.market).length >= 0;
    });
    // What a team selling or tanking won't take (null: he isn't one, or the rule is off).
    const hisSelling = !!model.sellerVet?.rule && sellingTeam(him.direction);
    // No dues paid ahead in a weak league, nor in one the user is leaving (a season they won't play).
    const duesWall = (!!model.duesWall?.rule && !!input.dues?.weak) || !!myDirection?.leaving;
    const found: Candidate[] = [];
    for (const ask of askSides) {
      const asked = sumOf(ask);
      const turnedDown = input.priced?.(partnerId, ask.keys) ?? null;
      const win = windowRule ? windowOf(ask) : null;
      for (const give of offerSides) {
        const given = sumOf(give);
        if (input.moves && !give.moves && !ask.moves) continue;
        stats.considered++;
        const big = Math.max(give.even, ask.even);
        const myBodies = myLine ? bodiesOf(ask, myLine) - bodiesOf(give, myLine) : 0;
        // A small trade only when it takes bodies off a roster over its crunch: a cut-list player for a later pick.
        const shedding = !!myLine && myLine.room < 0 && myBodies < 0;
        if (!(big >= (shedding ? CRUNCH_MIN_PACKAGE : model.minPackage)) || !(big > 0)) continue;
        const key = input.probe || input.skip ? tradeFingerprint(partnerId, give.keys, ask.keys) : "";
        const out = (why: RejectReason) => { reject(why); if (input.probe && key === input.probe) probe = why; };
        if (win?.main) { out("farPick"); continue; }
        if (laterRule && laterPick(give, ask)) { out("laterPick"); continue; }
        if (qbRoom && (qbRoomBreak(myQbs!, give.qb, ask.qb, model.qbRoom) || qbRoomBreak(hisQbs!, ask.qb, give.qb, model.qbRoom))) { out("qbRoom"); continue; }
        if (model.latePick.rule && (lateForYoung(give.assets, ask.assets, model, teams) || lateForYoung(ask.assets, give.assets, model, teams))) { out("lateForYoung"); continue; }
        if (hisSelling && sellerVetWhy(give.assets, him.direction, model.sellerVet)) { out("sellerVet"); continue; }
        if (model.posNeed?.rule && (unneeded(give, ask, partnerId) || unneeded(ask, give, myRosterId))) { out("posNeed"); continue; }
        // Both edge lines at owners' prices (seenShare): a young player costs more than his market price.
        const userEdge = (ask.seen - give.seen) / Math.max(give.seen, ask.seen);
        if (-userEdge < -model.maxBehind) { out("lowball"); continue; }
        if (userEdge < -loose) { out("userBehind"); continue; }
        const chance = liftedChance(chanceOf(featuresFromSides(give.accept, ask.accept, owner.deals, owner.capableQbs), acceptModel), wants ? liftOf(give, ask) : 1);
        if (chance < minChance) { out("chance"); continue; }
        if (turnedDown != null && give.even < turnedDown * (1 + PRICED_STEP)) { out("priced"); continue; }
        if (duesWall && duesOf(give, myRosterId) > 0) { out("duesWall"); continue; }
        const resale = RESALE_SHARE * (ask.even - give.even);
        const gain = asked.a + given.a + resale + stanceOf(ask) - stanceOf(give) + timingShare * (ask.timing - give.timing) + (ask.slot - give.slot) + keepMine(give, ask) - duesOf(give, myRosterId)
          - cutShift(myLine, myBodies) - (win?.cost ?? 0);
        if (gain < Math.max(model.minGain, model.minGainShare * big) * 0.5) { out("gain"); continue; }
        // The one-piece-at-a-time numbers are rough for his side too: only a clear loss for him is cut here.
        const hisCuts = hisLine ? cutShift(hisLine, bodiesOf(give, hisLine) - bodiesOf(ask, hisLine)) : 0;
        if (asked.b + given.b - resale + keepHis(give, ask) - duesOf(ask, partnerId) - hisCuts < (model.theirFloorShare - FIRST_PASS_SLACK) * big) { out("theirGain"); continue; }
        if (input.skip?.has(key)) { out("skipped"); continue; }
        if (input.tweak && input.tweak(partnerId, give.keys, ask.keys) != null) { out("tweak"); continue; }
        if (input.probe && key === input.probe) probe = "unread";
        found.push({ give, ask, chance, score: scoreOf(chance, gain), key: key || tradeFingerprint(partnerId, give.keys, ask.keys), edge: userEdge });
      }
    }
    found.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    const perAsk = new Map<string, number>();
    const picked: Candidate[] = [];
    for (const c of found) {
      if (picked.length >= model.perPartner) break;
      const askKey = c.ask.keys.join(",");
      const n = perAsk.get(askKey) ?? 0;
      if (n >= model.perAsk) continue;
      perAsk.set(askKey, n + 1);
      picked.push(c);
    }
    reject("unread", found.length - picked.length);

    // Pass 2.
    for (const c of picked) {
      const tradeIn: TradeInput = { a: sideInput(myRosterId, c.give.pieces), b: sideInput(partnerId, c.ask.pieces) };
      const read = engine.readTrade(tradeIn);
      stats.engineReads++; stats.read++;
      if (input.probe && c.key === input.probe) probe = "read";
      if (!read) continue;
      if (read.b.senseless) { reject("senseless"); continue; }
      const big = Math.max(read.a.market.gives, read.a.market.gets);
      const fit = tradeFit(engine, ctx, tradeIn, myProfile, hisProfile, model.floorShare);
      const gain = sideGain(read.a, myProfile, ctx, {
        fit: fit.a,
        dropCost: dropCostOf(engine, input, myRosterId, read.a),
        stance: stanceOf(c.ask) - stanceOf(c.give),
        timing: timingShare * (c.ask.timing - c.give.timing),
        cornerstone: keepMine(c.give, c.ask),
        dues: duesOf(c.give, myRosterId),
        slot: c.ask.slot - c.give.slot,
        window: windowRule ? windowOf(c.ask).cost : 0,
      });
      const theirs = sideGain(read.b, hisProfile, ctx, {
        fit: fit.b,
        dropCost: dropCostOf(engine, input, partnerId, read.b),
        cornerstone: keepHis(c.give, c.ask),
        dues: duesOf(c.ask, partnerId),
      });
      if (gain.total < Math.max(model.minGain, model.minGainShare * big)) { reject("gain"); continue; }
      if (theirs.total < model.theirFloorShare * big) { reject("theirGain"); continue; }
      const titleGain = read.a.title ? read.a.title.after - read.a.title.before : 0;
      const allowed = pushing
        ? Math.min(model.userBehind.cap, model.userBehind.base + model.userBehind.perTitlePoint * Math.max(0, titleGain))
        : model.userBehind.base;
      if (c.edge < -allowed) { reject("userBehind"); continue; }
      if (model.lateVetRule && !pushing && read.a.flags.some((f) => f.code === "mainLate")) { reject("lateVet"); continue; }
      scored.push({ partnerRosterId: partnerId, give: c.give, ask: c.ask, read, chance: c.chance, gain, theirs, score: scoreOf(c.chance, gain.total), key: c.key, edge: c.edge });
    }
  };

  const result = (): TradeBoard => {
    // An offer under a typical offer's chance needs a gain in the top share of everything that passed.
    const gains = scored.map((s) => s.gain.total).sort((a, b) => a - b);
    const topGain = quantile(gains, 1 - model.topGainShare);
    const ranked = scored.filter((s) => {
      if (s.chance >= base || s.gain.total >= topGain) return true;
      reject("longShot");
      return false;
    }).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    stats.passed = ranked.length;

    const limit = input.limit ?? model.limit;
    // The caps spread a board over owners and pieces. They don't apply to what the user asked for.
    const mustGet = new Set(input.mustGet ?? []), mustGive = new Set(input.mustGive ?? []);
    const oneOwner = input.partners?.length === 1;
    const partnerCap = oneOwner ? Infinity : model.caps.partner;
    const askedCap = oneOwner ? Infinity : model.caps.asked;
    const sameAskCap = mustGet.size > 0 ? Infinity : model.caps.sameAsk;
    const perPartner = new Map<number, number>(), asked = new Map<string, number>(), given = new Map<string, number>(), askSets = new Map<string, number>(), looks = new Set<string>();
    const shown: Scored[] = [], behind: Scored[] = [];
    for (const s of ranked) {
      const askSet = `${s.partnerRosterId}|${s.ask.keys.join(",")}`;
      const look = tradeLook(s.partnerRosterId, s.give.pieces.map((p) => p.asset), s.ask.pieces.map((p) => p.asset));
      // The same offer to the eye (a pick swapped for its twin) is dropped, not kept behind the board.
      if (looks.has(look)) continue;
      const fits = shown.length < limit
        && (perPartner.get(s.partnerRosterId) ?? 0) < (oneOwner ? partnerCap : Math.min(partnerCap, input.partnerCap?.(s.partnerRosterId) ?? Infinity))
        && (askSets.get(askSet) ?? 0) < sameAskCap
        && s.ask.keys.every((key) => mustGet.has(key) || (asked.get(`${s.partnerRosterId}|${key}`) ?? 0) < askedCap)
        && s.give.keys.every((key) => mustGive.has(key) || (given.get(key) ?? 0) < model.caps.given);
      if (!fits) { if (behind.length < model.pool) behind.push(s); continue; }
      shown.push(s);
      askSets.set(askSet, (askSets.get(askSet) ?? 0) + 1);
      looks.add(look);
      perPartner.set(s.partnerRosterId, (perPartner.get(s.partnerRosterId) ?? 0) + 1);
      for (const key of s.ask.keys) asked.set(`${s.partnerRosterId}|${key}`, (asked.get(`${s.partnerRosterId}|${key}`) ?? 0) + 1);
      for (const key of s.give.keys) given.set(key, (given.get(key) ?? 0) + 1);
    }
    const finish = (s: Scored): BoardTrade => {
      const owner = input.owner(s.partnerRosterId);
      const facts: AcceptFacts = { gets: s.give.pieces.map((p) => p.accept), gives: s.ask.pieces.map((p) => p.accept), deals: owner.deals, capableQbs: owner.capableQbs };
      const accept = acceptChance(facts, acceptModel);
      const giveAssets = s.give.pieces.map((p) => p.asset), getAssets = s.ask.pieces.map((p) => p.asset);
      const wants = input.wants?.(s.partnerRosterId)?.read(giveAssets, getAssets) ?? null;
      return {
        key: s.key, partnerRosterId: s.partnerRosterId,
        give: giveAssets, get: getAssets,
        input: { a: sideInput(myRosterId, s.give.pieces), b: sideInput(s.partnerRosterId, s.ask.pieces) },
        read: s.read, chance: liftedChance(accept.chance, wants?.lift), accept, wants, facts, gain: s.gain, theirs: s.theirs, score: s.score, seenEdge: s.edge,
        purpose: purposeOf(s.gain, myProfile.tank), shape: `${s.give.pieces.length} for ${s.ask.pieces.length}`,
        longShot: s.chance < base,
      };
    };
    return { trades: shown.map(finish), pool: behind.map(finish), typicalChance: base, probe, stats: { ...stats, rejected: { ...stats.rejected } } };
  };

  return { partners, runPartner, result };
}

/** The whole board in one go (tests and the offline check; a screen runs owner by owner). */
export function buildTradeBoard(input: BoardInput): TradeBoard {
  const run = startTradeBoard(input);
  for (const id of run.partners) run.runPartner(id);
  return run.result();
}

/** The lines an offer is held to, as `readOffer` worked them out (the why-not tool prints them). */
export interface OfferBars {
  /** The bigger of the two packages at the even exponent. */
  big: number;
  /** The smallest gain to the user's team worth an offer, and to his. */
  gain: number;
  theirs: number;
  /** How far behind on the market the user may come out (a share of the bigger package). */
  allowedBehind: number;
  /** The user's team is pushing for this season (the bar above moves with title odds; aging starters are allowed). */
  pushing: boolean;
}

export type OfferRead = {
  read: TradeRead; chance: number; gain: GainRead; theirs: GainRead; score: number; trips: RejectReason[]; bars: OfferBars;
  /** What the owner said he wants or has put up that the offer meets (the lift is already in `chance`). */
  wants: WantsLift | null;
  /** When he turned down this offer but for the user's picks (the "tweak" trip; ms, null without it). */
  tweakAt: number | null;
  /** The user's edge at owners' prices (seenEdge): what the lowball line and the user's own line read. */
  seenEdge: number;
  /** What the trade does to each team's quarterback room (qbRoomBreak: null = fine), with the counts behind it. Null
   *  when the rule is off, the league starts one QB, or no rosters were given. */
  qbRoom: {
    mine: QbRoomWhy | null; his: QbRoomWhy | null;
    mineBefore: QbCount; hisBefore: QbCount;
    /** The user's side: the QBs he gives and the ones he gets. */
    gives: QbCount; gets: QbCount;
    /** How many of the league's QBs count as starters (QbRoom: starterPerTeam × teams). */
    starterRank: number;
  } | null;
};

export type OfferInput = Pick<BoardInput, "engine" | "owner" | "wants" | "young" | "shift" | "openSpots" | "crunch" | "profile" | "model" | "acceptModel" | "priced" | "tweak" | "taxiRookies" | "at" | "dues" | "slot"> & { rosters?: BoardInput["rosters"]; picks?: BoardInput["picks"] };

/** The gain context `readOffer` builds, made once for many reads of one engine (the Calculator's nearby offers). */
export const offerContext = (input: Pick<BoardInput, "engine" | "young">): GainContext => gainContext(input.engine, { young: input.young });

/**
 * One offer read the generator's way, whoever built it (the Calculator, a received offer, a real trade in the
 * offline check): the chance, what it is worth to both teams, and which of the board's cuts it would trip.
 * `ctx`: offerContext(input), when many offers are read on one engine.
 */
export function readOffer(input: OfferInput, trade: TradeInput, ctx: GainContext = offerContext(input)): OfferRead | null {
  const model = input.model ?? GENERATOR_MODEL, acceptModel = input.acceptModel ?? ACCEPT_MODEL;
  const { engine } = input;
  const read = engine.readTrade(trade);
  if (!read) return null;
  const me = engine.team(trade.a.rosterId), him = engine.team(trade.b.rosterId);
  const myProfile = input.profile ?? ownProfile(me?.direction ?? null), hisProfile = otherProfile(him?.direction ?? null);
  const pieces = (assets: readonly EngineAsset[]): AcceptPiece[] => assets.map((a) => ({ value: a.market, pick: a.kind === "pick", position: a.kind === "player" ? a.pos : null }));
  const owner = input.owner(trade.b.rosterId);
  const wants = input.wants?.(trade.b.rosterId)?.read(read.a.gives, read.b.gives) ?? null;
  const chance = liftedChance(chanceOf(featuresFromSides(acceptSide(pieces(read.a.gives), acceptModel.k), acceptSide(pieces(read.b.gives), acceptModel.k), owner.deals, owner.capableQbs), acceptModel), wants?.lift);
  const fit = tradeFit(engine, ctx, trade, myProfile, hisProfile, model.floorShare);
  const pushing = me?.direction?.lane === "push";
  const timingShare = input.at == null ? 0 : pushing ? model.timingShare.push : model.timingShare.other;
  const timingSum = (assets: readonly EngineAsset[]): number => assets.reduce((s, a) => s + a.market * assetTiming(a, input.at!, input.rosters?.length ?? null).change, 0);
  const slotSum = (assets: readonly EngineAsset[]): number => assets.reduce((s, a) => s + a.market * (input.slot?.(a) || 0), 0);
  // Young cornerstones and held young players: each one moved by himself gives both teams' own read of him, and the
  // top-up from there.
  let keepMine = 0, keepHis = 0;
  const keepOf = (assets: readonly EngineAsset[], fromMe: boolean) => {
    for (const a of assets) {
      const young = heldYoung(a, model.youth);
      if (a.kind !== "player" || (!young && !isCornerstone(a))) continue;
      const w = pieceWorth(engine, ctx, trade.a.rosterId, trade.b.rosterId, myProfile, hisProfile, { players: [a.id], picks: [] }, fromMe, model.floorShare);
      const ka = cornerstoneTopUp(a, fromMe ? -w.a : w.a, myProfile, ctx, young), kb = cornerstoneTopUp(a, fromMe ? w.b : -w.b, hisProfile, ctx, young);
      keepMine += fromMe ? -ka : ka;
      keepHis += fromMe ? kb : -kb;
    }
  };
  keepOf(read.a.gives, true);
  keepOf(read.a.gets, false);
  if (!pushing && model.cornerstonePremium > 0) keepMine -= cornerstonePremium(read.a.gives, ctx, model.cornerstonePremium, input.shift);
  // League dues paid ahead for the picks each side gives.
  const duesFor = (assets: readonly EngineAsset[], rosterId: number, mine: boolean): number => {
    if (!input.dues || !(input.dues.perSeason > 0)) return 0;
    const seasons = duesPickSeasons(assets, rosterId, input.dues.rounds);
    const through = ownPicksTradedThrough(input.picks ?? [], rosterId, input.dues.rounds);
    return duesSeasons(seasons, engine.season + model.dues.fromYearsOut, through, mine ? input.dues.paid : undefined).length * input.dues.perSeason * (mine ? 1 : model.dues.otherShare);
  };
  // Picks past the user's window, as the board reads them: each one's read to the user's team moved by itself, and
  // the market's half of it, less the share that still counts.
  const myDirection = me?.direction ?? null;
  const windowRule = model.window.rule && windowApplies(engine, myDirection);
  let windowCost = 0;
  if (windowRule) {
    for (const a of read.a.gets) {
      if (a.kind !== "pick" || !pastWindow(engine, a, myDirection)) continue;
      const pick = trade.b.picks.find((p) => pickKeyOf(p) === a.key);
      const w = pick ? pieceWorth(engine, ctx, trade.a.rosterId, trade.b.rosterId, myProfile, hisProfile, { players: [], picks: [pick] }, false, model.floorShare) : null;
      windowCost += (1 - model.window.share) * (Math.max(0, w?.a ?? 0) + RESALE_SHARE * a.market);
    }
  }
  const gain = sideGain(read.a, myProfile, ctx, {
    fit: fit.a, dropCost: dropCostOf(engine, input, trade.a.rosterId, read.a),
    window: windowCost,
    stance: stanceValue(read.a.gets, ctx, input.shift) - stanceValue(read.a.gives, ctx, input.shift),
    timing: timingShare === 0 ? 0 : timingShare * (timingSum(read.a.gets) - timingSum(read.a.gives)),
    cornerstone: keepMine,
    dues: duesFor(read.a.gives, trade.a.rosterId, true),
    slot: input.slot ? slotSum(read.a.gets) - slotSum(read.a.gives) : 0,
  });
  const theirs = sideGain(read.b, hisProfile, ctx, {
    fit: fit.b, dropCost: dropCostOf(engine, input, trade.b.rosterId, read.b),
    cornerstone: keepHis,
    dues: duesFor(read.b.gives, trade.b.rosterId, false),
  });
  const big = Math.max(read.a.market.gives, read.a.market.gets);
  const titleGain = read.a.title ? read.a.title.after - read.a.title.before : 0;
  const allowed = pushing ? Math.min(model.userBehind.cap, model.userBehind.base + model.userBehind.perTitlePoint * Math.max(0, titleGain)) : model.userBehind.base;
  const bars: OfferBars = { big, gain: Math.max(model.minGain, model.minGainShare * big), theirs: model.theirFloorShare * big, allowedBehind: allowed, pushing };
  const trips: RejectReason[] = [];
  const teams = input.rosters?.length || 12;
  const edge = seenEdge(read.a.gives, read.a.gets, model, engine.k, teams);
  if (edge > model.maxBehind) trips.push("lowball");
  if (edge < -allowed) trips.push("userBehind");
  if (chance < model.minChanceShare * acceptModel.base.rate) trips.push("chance");
  if (gain.total < bars.gain) trips.push("gain");
  const myLine = cutLine(engine, trade.a.rosterId, input.crunch?.(trade.a.rosterId));
  const shedding = !!myLine && myLine.room < 0 && crunchBodies(read.a.gets, myLine.draftSeason) < crunchBodies(read.a.gives, myLine.draftSeason);
  if (big < (shedding ? CRUNCH_MIN_PACKAGE : model.minPackage)) trips.push("small");
  if (theirs.total < bars.theirs) trips.push("theirGain");
  if (read.b.senseless) trips.push("senseless");
  if (model.lateVetRule && !pushing && (read.a.flags.some((f) => f.code === "mainLate") || read.a.gets.some((a) => isLateVet(engine, a, me?.direction ?? null)))) trips.push("lateVet");
  const turnedDown = input.priced?.(trade.b.rosterId, read.b.gives.map(pieceKey)) ?? null;
  if (turnedDown != null && read.a.market.gives < turnedDown * (1 + PRICED_STEP)) trips.push("priced");
  const mainGet = bestPiece(read.a.gets);
  if (windowRule && mainGet && pastWindow(engine, mainGet, myDirection)) trips.push("farPick");
  const tweakAt = input.tweak?.(trade.b.rosterId, read.a.gives.map(pieceKey), read.b.gives.map(pieceKey)) ?? null;
  if (tweakAt != null) trips.push("tweak");
  if (laterPickRule(model, input.taxiRookies) && givesForLaterPick(read.a.gives, read.a.gets)) trips.push("laterPick");
  if (lateForYoung(read.a.gives, read.a.gets, model, teams) || lateForYoung(read.a.gets, read.a.gives, model, teams)) trips.push("lateForYoung");
  if (sellerVetWhy(read.a.gives, him?.direction ?? null, model.sellerVet)) trips.push("sellerVet");
  if (((model.duesWall?.rule && input.dues?.weak) || myDirection?.leaving) && gain.dues > 0) trips.push("duesWall");
  if (unneededAt(engine, trade.a.rosterId, read.a.gets, read.a.gives, model.posNeed) || unneededAt(engine, trade.b.rosterId, read.a.gives, read.a.gets, model.posNeed)) trips.push("posNeed");
  // The quarterback room, both teams' (needs the league's rosters to rank its QBs).
  const room = input.rosters ? qbRoomOf(engine, input.rosters, model) : null;
  let qbRoom: OfferRead["qbRoom"] = null;
  if (room) {
    const gives = qbCountOf(room, read.a.gives), gets = qbCountOf(room, read.a.gets);
    const mineBefore = room.roster(trade.a.rosterId), hisBefore = room.roster(trade.b.rosterId);
    qbRoom = {
      mine: qbRoomBreak(mineBefore, gives, gets, model.qbRoom), his: qbRoomBreak(hisBefore, gets, gives, model.qbRoom),
      mineBefore, hisBefore, gives, gets, starterRank: model.qbRoom.starterPerTeam * room.teams,
    };
    if (qbRoom.mine || qbRoom.his) trips.push("qbRoom");
  }
  return { read, chance, gain, theirs, score: Math.pow(chance, model.chancePower) * gain.total, trips, bars, wants, tweakAt, seenEdge: edge, qbRoom };
}
