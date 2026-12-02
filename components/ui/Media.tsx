"use client";
// Pictures from Sleeper (site revamp R2; the R0 rules board: "Logos, avatars and headshots come
// from Sleeper"): a player's headshot, an NFL team's logo, and a league's or owner's avatar. All
// are free and served from sleepercdn.com, which the CSP already allows (next.config.ts img-src).
// Each falls back to initials on a grey square when there is no picture or it fails to load.
import { useState } from "react";

const SLEEPER_CDN = "https://sleepercdn.com";

export const playerPhotoUrl = (playerId: string) => `${SLEEPER_CDN}/content/nfl/players/thumb/${encodeURIComponent(playerId)}.jpg`;
export const teamLogoUrl = (team: string) => `${SLEEPER_CDN}/images/team_logos/nfl/${encodeURIComponent(team.toLowerCase())}.png`;
export const sleeperAvatarUrl = (avatar: string) => `${SLEEPER_CDN}/avatars/thumbs/${encodeURIComponent(avatar)}`;

/** "Gridiron Guild" → "GG"; "?" when there is nothing to use. */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** A team defence's Sleeper id is the team's abbreviation ("KC"); everyone else has a number. */
const isTeamId = (id: string) => /^[A-Z]{2,3}$/.test(id);

function Picture({
  src, name, size, round, className,
}: {
  src: string | null;
  name: string;
  size: number;
  round: boolean;
  className: string;
}) {
  // Remember which address failed, so a new src gets its own try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const shape = round ? "rounded-full" : size >= 48 ? "rounded-[14px]" : "rounded-lg";
  if (src && failedSrc !== src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- the app renders every image with a plain <img> (next.config.ts images.unoptimized)
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        onError={() => setFailedSrc(src)}
        className={`shrink-0 bg-selected object-cover ${shape} ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center bg-selected font-semibold text-ink-2 ${shape} ${className}`}
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.36)) }}
    >
      {initials(name)}
    </span>
  );
}

/** A player's Sleeper headshot (round), or his team's logo for a team defence. Decorative: put
 *  the name beside it. */
export function PlayerPhoto({ playerId, name, size = 32, className = "" }: { playerId: string | null | undefined; name: string; size?: number; className?: string }) {
  const src = playerId ? (isTeamId(playerId) ? teamLogoUrl(playerId) : playerPhotoUrl(playerId)) : null;
  return <Picture src={src} name={name} size={size} round className={className} />;
}

/** An NFL team's logo ("KC"). Free agents (no team) show "FA". */
export function TeamLogo({ team, size = 20, className = "" }: { team: string | null | undefined; size?: number; className?: string }) {
  if (!team) {
    return (
      <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-md bg-selected font-semibold text-ink-3 ${className}`} style={{ width: size, height: size, fontSize: 12 }}>
        FA
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- see Picture
  return <img src={teamLogoUrl(team)} alt="" width={size} height={size} loading="lazy" className={`shrink-0 object-contain ${className}`} style={{ width: size, height: size }} />;
}

/** A league's or owner's Sleeper avatar. Leagues are rounded squares, owners round. */
export function Avatar({
  avatar, name, size = 26, round = false, className = "",
}: {
  /** Sleeper's avatar id, or a full image address (Sleeper sends some owners' as a URL). */
  avatar: string | null | undefined;
  name: string;
  size?: number;
  round?: boolean;
  className?: string;
}) {
  const src = avatar ? (/^https?:\/\//.test(avatar) ? avatar : sleeperAvatarUrl(avatar)) : null;
  return <Picture src={src} name={name} size={size} round={round} className={className} />;
}
