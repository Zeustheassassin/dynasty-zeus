"use client";
import EmptyState from "../../ui/EmptyState";
import { POS_COLOR } from "../../../lib/uiTheme";
import {
  PLAYER_TIERS, TIER_META, summarizeTiersByGroup,
  type PlayerTier, type TierReportRow,
} from "../../../lib/draft/playerTier";

interface GradesTabProps {
  tierReport: TierReportRow[];
}

/** The tier most players in a slot range turned into (the first of a tie, best first). */
function topTier(counts: Record<PlayerTier, number>): PlayerTier | null {
  let best: PlayerTier | null = null;
  for (const t of PLAYER_TIERS) if (counts[t] > 0 && (best == null || counts[t] > counts[best])) best = t;
  return best;
}

/**
 * Pick Slot Grades: what each draft slot turned into, from the user's own tier grades on the Consensus Board.
 * Recoloured in the site revamp's R14a (the user, DR-8: used "rarely, to prove points; the colouring is hard on the
 * eyes"): the summary's numbers are neutral and only each slot range's most common outcome takes its tier's colour,
 * so the eye lands on the answer; the tiers follow the site's green / neutral / red (lib/draft/playerTier.ts).
 */
export default function GradesTab({ tierReport }: GradesTabProps) {
  if (tierReport.length === 0) {
    return (
      <EmptyState>
        No grades recorded yet. Use the tier buttons on the Consensus Board to grade players
        — ★ Star, S Starter, F Flex, B Bench Depth, R Roster Clogger, X Cut.
      </EmptyState>
    );
  }

  const summaryGroups = summarizeTiersByGroup(tierReport);

  return (
    <div className="space-y-4">
      {summaryGroups.length > 0 && (
        <div className="rounded-[14px] border border-line bg-card overflow-hidden">
          <div className="px-4 py-3 border-b border-line">
            <div className="text-[16px] font-semibold text-ink">Grade summary by pick slot</div>
            <div className="text-[13px] text-ink-3 mt-0.5">
              What each slot range turned into, from your own tier grades. The most common outcome in each range is coloured.
            </div>
          </div>
          <div className="overflow-x-auto lg:overflow-x-visible">
            <table className="w-full text-[13px] border-collapse min-w-max lg:min-w-0 tabular-nums">
              <thead>
                <tr className="border-b border-line">
                  <th className="px-3 py-2 text-left w-36 sticky left-0 bg-card"><span className="sr-only">Outcome</span></th>
                  {summaryGroups.map((g) => (
                    <th key={g.label} className="px-2 py-2 text-center text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3 whitespace-nowrap">
                      {g.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PLAYER_TIERS.map((tier) => {
                  const meta = TIER_META[tier];
                  return (
                    <tr key={tier} className="border-t border-line first:border-t-0">
                      <td className="px-3 py-2 font-semibold whitespace-nowrap sticky left-0 bg-card text-ink-2">
                        <span className={`mr-1.5 ${meta.text}`} aria-hidden="true">{meta.glyph}</span>{meta.label}
                      </td>
                      {summaryGroups.map((g) => {
                        const pct = g.total ? Math.round((g.counts[tier] / g.total) * 100) : 0;
                        const top = topTier(g.counts) === tier;
                        return (
                          <td
                            key={g.label}
                            className={`px-2 py-2 text-center ${top ? `font-bold ${meta.text}` : pct === 0 ? "text-ink-3/50" : "text-ink-2"}`}
                          >
                            {pct}%
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                <tr className="border-t border-line-strong">
                  <td className="px-3 py-2 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3 sticky left-0 bg-card">Graded</td>
                  {summaryGroups.map((g) => (
                    <td key={g.label} className="px-2 py-2 text-center text-[12px] text-ink-3">{g.total}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="space-y-1">
        <div className="grid grid-cols-[4rem_1fr_4rem] gap-2 px-3 pb-1 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">
          <span>Slot</span>
          <span>Outcome mix</span>
          <span className="text-right">Players</span>
        </div>
        {tierReport.map((row) => (
          <details key={row.slot} className="group rounded-xl border border-line bg-card overflow-hidden">
            <summary className="grid grid-cols-[4rem_1fr_4rem] gap-2 items-center px-3 py-2.5 cursor-pointer list-none select-none hover:bg-raised transition">
              <span className="font-display text-[18px] font-bold text-ink tabular-nums">{row.slot}</span>
              <div className="flex flex-col gap-1">
                <div className="flex h-2 rounded-full overflow-hidden bg-line">
                  {PLAYER_TIERS.map((tier) => (
                    row.rates[tier] > 0 && (
                      <div
                        key={tier}
                        className={`${TIER_META[tier].bar} transition-all`}
                        style={{ width: `${row.rates[tier] * 100}%` }}
                        title={`${TIER_META[tier].label}: ${row.counts[tier]}`}
                      />
                    )
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-ink-2 tabular-nums">
                  {PLAYER_TIERS.map((tier) => (
                    row.counts[tier] > 0 && (
                      <span key={tier}>
                        <span className={`font-semibold ${TIER_META[tier].text}`}>{TIER_META[tier].glyph}</span>{" "}
                        {Math.round(row.rates[tier] * 100)}% ({row.counts[tier]})
                      </span>
                    )
                  ))}
                </div>
              </div>
              <span className="text-[13px] text-ink-3 text-right tabular-nums">{row.total}</span>
            </summary>
            <div className="border-t border-line divide-y divide-line bg-ground">
              {row.players.map((p) => {
                const meta = TIER_META[p.tier];
                return (
                  <div key={`${p.year}-${p.name}`} className="flex items-center gap-3 px-3 py-2">
                    <span className={`text-[12px] font-bold w-7 ${POS_COLOR[p.position] ?? "text-ink-3"}`}>{p.position}</span>
                    <span className="text-[14px] text-ink flex-1 truncate">{p.name}</span>
                    <span className="text-[13px] text-ink-3">{p.year}</span>
                    <span className="text-[13px] font-semibold whitespace-nowrap text-ink-2">
                      <span className={`mr-1 ${meta.text}`} aria-hidden="true">{meta.glyph}</span>{meta.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
