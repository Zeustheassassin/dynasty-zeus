import Badge from "./Badge";

/** League Overview's Playoff% colors: 50%+ green, 25%+ amber, below that red. */
export const playoffOddsTone = (odds: number) => (odds >= 50 ? "good" : odds >= 25 ? "warning" : "critical");

/** "62% playoff": the user's odds from the league's last saved sim (getPlayoffOdds). Null means
 *  the league has no saved sim yet (it runs on its own within the hour): a muted "No sim" pill rather than a 0%. */
export default function PlayoffOddsBadge({ odds, className = "" }: { odds: number | null; className?: string }) {
  if (odds == null) {
    return (
      <span title="No playoff odds yet: the league's sim runs on its own within the hour">
        <Badge tone="neutral" className={`text-slate-500 ${className}`}>No sim</Badge>
      </span>
    );
  }
  return (
    <span title="Playoff odds from the league's last saved sim">
      <Badge tone={playoffOddsTone(odds)} className={`font-mono ${className}`}>{odds}% playoff</Badge>
    </span>
  );
}
