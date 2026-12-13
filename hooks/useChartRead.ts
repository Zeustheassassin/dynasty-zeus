"use client";
// The user's depth chart as the rest of the app reads it (stage D5 of the
// 2026-12-13 offseason depth chart plan): the player card, the injury
// alert's next man up, the startup advice's handcuffs. The rules are in
// lib/depthChartPlaces.ts; the chart and its saves in hooks/useDepthChart.ts;
// the stays / goes calls in hooks/useContractSituation.ts.
//
// The ladders are built once for every reader at a time: the last inputs and
// their read are kept here, so the alert feed, the card and the startup page
// share one build.

import { useMemo } from "react";
import { useContractSituation } from "./useContractSituation";
import { useDepthChart } from "./useDepthChart";
import { chartPlayersFrom, readChart, type ChartRead } from "../lib/depthChartPlaces";
import type { DepthChartDoc } from "../lib/depthChartBuilder";
import type { ContractOverrides, ContractSituationResponse } from "../lib/contractSituation";
import type { SleeperPlayer } from "../lib/types";

let last: { key: readonly unknown[]; read: ChartRead } | null = null;

/** The read for these inputs: the last one when every input is the same object (the shared build). */
function sharedRead(
  doc: DepthChartDoc, season: number, players: Record<string, SleeperPlayer>,
  situation: ContractSituationResponse | null, overrides: ContractOverrides, values: Record<string, number> | null | undefined,
): ChartRead {
  const key = [doc, season, players, situation, overrides, values] as const;
  if (last && last.key.every((v, i) => v === key[i])) return last.read;
  const read = readChart(doc, chartPlayersFrom(players, situation, overrides, values, season), season);
  last = { key, read };
  return read;
}

/** His chart's read, or null while it is off (`enabled` false: nothing is loaded) or the players aren't in yet.
 *  `values` is only the ladders' last tie-break (pass what the caller has; none = names). */
export function useChartRead(
  players: Record<string, SleeperPlayer>,
  values: Record<string, number> | null | undefined,
  enabled = true,
): ChartRead | null {
  const { doc, season } = useDepthChart(enabled);
  const { situation, overrides } = useContractSituation(enabled);
  return useMemo(
    () => (enabled && Object.keys(players).length ? sharedRead(doc, season, players, situation, overrides, values) : null),
    [enabled, doc, season, players, situation, overrides, values],
  );
}
