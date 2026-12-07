"use client";
import { createContext, useContext } from "react";

/**
 * The prospect report's colours, grids and number sizes: the app's dark slate
 * look. One theme today; the report's parts read it through useReportTheme, so
 * a second look (the old Print / PDF copy was a white one, removed 2026-12-07
 * for the shared player page) is one more theme and a provider.
 */
export interface ReportTheme {
  card: string;
  divider: string;
  title: string;
  heading: string;
  label: string;
  strong: string;
  body: string;
  muted: string;
  dim: string;
  track: string;
  fill: { chart: string; pff: string };
  chip: { good: string; mid: string; low: string };
  pos: string;
  neg: string;
  tile: string;
  tilePrimary: string;
  tilePrimaryLabel: string;
  pill: { role: string; grade: string; round: string };
  rowRule: string;
  /** Grids and number sizes: auto-fit on screen, denser on paper. */
  layout: {
    strip: string; lg: string; md: string; sm: string; band: string;
    valueLg: string; valueMd: string; valueSm: string; valuePrimary: string; valueScore: string;
  };
}

export const DARK_REPORT: ReportTheme = {
  card: "border-slate-800 bg-slate-900",
  divider: "border-slate-800",
  title: "text-slate-50",
  heading: "text-slate-200",
  label: "text-slate-400",
  strong: "text-slate-50",
  body: "text-slate-200",
  muted: "text-slate-400",
  dim: "text-slate-500",
  track: "bg-slate-800",
  fill: { chart: "bg-blue-400", pff: "bg-violet-400" },
  chip: {
    good: "border-emerald-800 bg-emerald-950 text-emerald-300",
    mid: "border-slate-700 bg-slate-800 text-slate-300",
    low: "border-red-900 bg-red-950 text-red-300",
  },
  pos: "text-emerald-400",
  neg: "text-red-400",
  tile: "border-slate-800 bg-slate-950/40",
  tilePrimary: "border-blue-800 bg-blue-950/30",
  tilePrimaryLabel: "text-blue-300",
  pill: {
    role: "border-blue-900 bg-blue-950 text-blue-300",
    grade: "border-slate-700 bg-slate-800 text-slate-300",
    round: "border-yellow-900 bg-yellow-950 text-yellow-300",
  },
  rowRule: "border-slate-800/70",
  layout: {
    strip: "grid-cols-[repeat(auto-fit,minmax(170px,1fr))]",
    lg: "grid-cols-[repeat(auto-fit,minmax(200px,1fr))]",
    md: "grid-cols-[repeat(auto-fit,minmax(160px,1fr))]",
    sm: "grid-cols-[repeat(auto-fit,minmax(130px,1fr))]",
    band: "grid-cols-[repeat(auto-fit,minmax(260px,1fr))]",
    valueLg: "text-4xl", valueMd: "text-3xl", valueSm: "text-xl", valuePrimary: "text-[44px]", valueScore: "text-3xl",
  },
};

const ReportThemeContext = createContext<ReportTheme>(DARK_REPORT);
export const useReportTheme = (): ReportTheme => useContext(ReportThemeContext);
