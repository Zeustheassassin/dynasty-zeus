// Renders a screen with the top bar's one refresh spot beside it (site revamp R2), so a test
// can press the screen's refresh the way the user does: in the top bar.
import type { ReactNode } from "react";
import { RefreshSpotProvider } from "@/lib/RefreshSpotContext";
import RefreshSpot from "@/components/shell/RefreshSpot";

export function WithRefreshSpot({ children }: { children: ReactNode }) {
  return (
    <RefreshSpotProvider>
      <RefreshSpot />
      {children}
    </RefreshSpotProvider>
  );
}

/** The top bar's refresh button's accessible name starts with this. */
export const REFRESH_BUTTON = /^Refresh: /;
