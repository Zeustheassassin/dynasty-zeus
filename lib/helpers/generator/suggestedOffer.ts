// ============================================================
// Which offers count as the Finder's (the user, 2026-12-08: "it doesnt really
// have to be sent from the calculator since it is a suggested offer. So this
// is technically the trade finder at work"). An offer the generator built (a
// card on the board, "Other ways to build it" / "Find a counter", a target
// search) can be opened in the Calculator before it is sent. Sent as it was
// suggested, it is logged as the Finder's (source FINDER); once a piece is
// added, dropped or swapped there, it is the user's own (CALCULATOR). The
// report card's Finder / Calculator split then grades what the Finder
// suggested apart from what the user changed. Pure.
// ============================================================

/** A trade in the Calculator as one string: the other team and both sides' pieces (player ids, pick keys), in any order. */
export function calcTradeSignature(partnerRosterId: number, give: readonly string[], get: readonly string[]): string {
  return `${Number(partnerRosterId)}|${[...give].sort().join(",")}|${[...get].sort().join(",")}`;
}

/** The source an offer the user sends from the Calculator is logged under. */
export function calcSendSource(suggested: string | null | undefined, onScreen: string): "FINDER" | "CALCULATOR" {
  return suggested != null && suggested !== "" && suggested === onScreen ? "FINDER" : "CALCULATOR";
}
