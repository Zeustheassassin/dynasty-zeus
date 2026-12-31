"use client";
import { useState } from "react";
import type { RouteType } from "../../../../lib/types";
import { defaultRouteVariant, depthRouteVariant, routeVariantMissing, type RouteVariant, type ThrowDepthRow } from "../../../../lib/scouting/routeVariants";

export interface UseRouteVariantReturn {
  /** The sub-route on screen: the play being edited, or the next route to log. */
  value: RouteVariant | null;
  /** Editing a route charted before sub-routes, still on its own route: it may stay blank. */
  legacy: boolean;
  set: (variant: RouteVariant) => void;
  /** A route button was picked: a new route starts on its default (Other on none). With the throw's depth row
   *  (the QB board), it starts on the route's sub-route for that depth when it has one. */
  pickRoute: (next: RouteType | null, current: RouteType | null, depthRow?: ThrowDepthRow | null) => void;
  /** The throw's depth row changed (the QB board): the sub-route follows it, until one is picked by hand. A saved
   *  play being edited keeps its own. */
  followDepth: (route: RouteType | null, depthRow: ThrowDepthRow | null) => void;
  /** After a log, or to leave an edit: the route's default. */
  reset: (route: RouteType | null) => void;
  startEdit: (variant: RouteVariant | null | undefined) => void;
  /** Still to pick (blocks Log Play / Save Edit). */
  missing: (route: RouteType | null) => boolean;
}

/**
 * Sub-route state for the WR, TE, QB and RB boards (lib/scouting/routeVariants.ts).
 * `initialRoute` = the route the board starts on.
 */
export function useRouteVariant(initialRoute: RouteType | null): UseRouteVariantReturn {
  const [value, setValue] = useState<RouteVariant | null>(() => defaultRouteVariant(initialRoute));
  const [legacy, setLegacy] = useState(false);
  // The sub-route on screen was picked by hand (or is a saved play's): the depth row no longer moves it.
  const [held, setHeld] = useState(false);

  return {
    value,
    legacy,
    set(variant) {
      setValue(variant);
      setHeld(true);
    },
    pickRoute(next, current, depthRow) {
      // Picking the route already on keeps the sub-route picked under it.
      if (next === current) return;
      setValue(depthRouteVariant(next, depthRow) ?? defaultRouteVariant(next));
      setLegacy(false);
      setHeld(false);
    },
    followDepth(route, depthRow) {
      if (!route || held) return;
      setValue(depthRouteVariant(route, depthRow) ?? defaultRouteVariant(route));
    },
    reset(route) {
      setValue(defaultRouteVariant(route));
      setLegacy(false);
      setHeld(false);
    },
    startEdit(variant) {
      setValue(variant ?? null);
      setLegacy(variant == null);
      setHeld(true);
    },
    missing(route) {
      return routeVariantMissing(route, value, legacy);
    },
  };
}
