// ============================================================
// NFL stadiums for game weather (stage 8 of the 2026-11-29 prediction-model
// plan). nflverse's games carry a stadium_id but no coordinates; this is the
// one-time table. `roof` is the stadium's build: "dome" never gets weather,
// "retractable" gets it only when nflverse says the roof was open (a roof
// not yet called before kickoff counts as closed: teams close it in bad
// weather, so the weather it would bring is small anyway).
// ============================================================

export type StadiumRoof = "outdoors" | "retractable" | "dome";

export interface NflStadium {
  name: string;
  lat: number;
  lon: number;
  roof: StadiumRoof;
}

export const NFL_STADIUMS: Readonly<Record<string, NflStadium>> = {
  ATL97: { name: "Mercedes-Benz Stadium", lat: 33.7554, lon: -84.4008, roof: "retractable" },
  BAL00: { name: "M&T Bank Stadium", lat: 39.278, lon: -76.6227, roof: "outdoors" },
  BOS00: { name: "Gillette Stadium", lat: 42.0909, lon: -71.2643, roof: "outdoors" },
  BUF00: { name: "Highmark Stadium", lat: 42.7738, lon: -78.787, roof: "outdoors" },
  CAR00: { name: "Bank of America Stadium", lat: 35.2258, lon: -80.8528, roof: "outdoors" },
  CHI98: { name: "Soldier Field", lat: 41.8623, lon: -87.6167, roof: "outdoors" },
  CIN00: { name: "Paycor Stadium", lat: 39.0955, lon: -84.5161, roof: "outdoors" },
  CLE00: { name: "Huntington Bank Field", lat: 41.5061, lon: -81.6995, roof: "outdoors" },
  DAL00: { name: "AT&T Stadium", lat: 32.7473, lon: -97.0945, roof: "retractable" },
  DEN00: { name: "Empower Field at Mile High", lat: 39.7439, lon: -105.0201, roof: "outdoors" },
  DET00: { name: "Ford Field", lat: 42.34, lon: -83.0456, roof: "dome" },
  GNB00: { name: "Lambeau Field", lat: 44.5013, lon: -88.0622, roof: "outdoors" },
  HOU00: { name: "NRG Stadium", lat: 29.6847, lon: -95.4107, roof: "retractable" },
  IND00: { name: "Lucas Oil Stadium", lat: 39.7601, lon: -86.1639, roof: "retractable" },
  JAX00: { name: "EverBank Stadium", lat: 30.3239, lon: -81.6373, roof: "outdoors" },
  KAN00: { name: "GEHA Field at Arrowhead Stadium", lat: 39.0489, lon: -94.4839, roof: "outdoors" },
  LAX01: { name: "SoFi Stadium", lat: 33.9535, lon: -118.3392, roof: "dome" },
  LAX97: { name: "Dignity Health Sports Park", lat: 33.8644, lon: -118.2611, roof: "outdoors" },
  LAX99: { name: "Los Angeles Memorial Coliseum", lat: 34.0141, lon: -118.2879, roof: "outdoors" },
  MIA00: { name: "Hard Rock Stadium", lat: 25.958, lon: -80.2389, roof: "outdoors" },
  MIN01: { name: "U.S. Bank Stadium", lat: 44.9737, lon: -93.2581, roof: "dome" },
  NAS00: { name: "Nissan Stadium", lat: 36.1665, lon: -86.7713, roof: "outdoors" },
  NOR00: { name: "Caesars Superdome", lat: 29.9511, lon: -90.0812, roof: "dome" },
  NYC01: { name: "MetLife Stadium", lat: 40.8135, lon: -74.0745, roof: "outdoors" },
  OAK00: { name: "Oakland Coliseum", lat: 37.7516, lon: -122.2005, roof: "outdoors" },
  PHI00: { name: "Lincoln Financial Field", lat: 39.9008, lon: -75.1675, roof: "outdoors" },
  PHO00: { name: "State Farm Stadium", lat: 33.5276, lon: -112.2626, roof: "retractable" },
  PIT00: { name: "Acrisure Stadium", lat: 40.4468, lon: -80.0158, roof: "outdoors" },
  SEA00: { name: "Lumen Field", lat: 47.5952, lon: -122.3316, roof: "outdoors" },
  SFO01: { name: "Levi's Stadium", lat: 37.4033, lon: -121.9694, roof: "outdoors" },
  TAM00: { name: "Raymond James Stadium", lat: 27.9759, lon: -82.5033, roof: "outdoors" },
  VEG00: { name: "Allegiant Stadium", lat: 36.0909, lon: -115.1833, roof: "dome" },
  WAS00: { name: "Northwest Stadium", lat: 38.9078, lon: -76.8645, roof: "outdoors" },
  // Games abroad.
  LON00: { name: "Wembley Stadium", lat: 51.556, lon: -0.2796, roof: "outdoors" },
  LON02: { name: "Tottenham Hotspur Stadium", lat: 51.6043, lon: -0.0664, roof: "outdoors" },
  GER00: { name: "Allianz Arena", lat: 48.2188, lon: 11.6247, roof: "outdoors" },
  MUN01: { name: "Allianz Arena", lat: 48.2188, lon: 11.6247, roof: "outdoors" },
  FRA00: { name: "Deutsche Bank Park", lat: 50.0686, lon: 8.6455, roof: "outdoors" },
  BER00: { name: "Olympiastadion Berlin", lat: 52.5147, lon: 13.2395, roof: "outdoors" },
  DUB00: { name: "Croke Park", lat: 53.3607, lon: -6.2512, roof: "outdoors" },
  MAD01: { name: "Santiago Bernabéu", lat: 40.4531, lon: -3.6883, roof: "retractable" },
  PAR00: { name: "Stade de France", lat: 48.9245, lon: 2.3602, roof: "outdoors" },
  MEX00: { name: "Estadio Banorte", lat: 19.3029, lon: -99.1505, roof: "outdoors" },
  SAO00: { name: "Neo Química Arena", lat: -23.5453, lon: -46.4742, roof: "outdoors" },
  RIO00: { name: "Maracanã", lat: -22.9121, lon: -43.2302, roof: "outdoors" },
  MEL00: { name: "Melbourne Cricket Ground", lat: -37.82, lon: 144.9834, roof: "outdoors" },
};

/** Games nflverse files under the home team's own stadium though they were played abroad (2025's). */
export const GAME_VENUE_OVERRIDES: Readonly<Record<string, string>> = {
  "2025_01_KC_LAC": "SAO00",
  "2025_04_MIN_PIT": "DUB00",
  "2025_05_MIN_CLE": "LON02",
  "2025_06_DEN_NYJ": "LON02",
  "2025_07_LA_JAX": "LON00",
  "2025_10_ATL_IND": "BER00",
  "2025_11_WAS_MIA": "MAD01",
};

/** The stadium a game was (or will be) played in. */
export const gameStadiumId = (g: { game_id: string; stadium_id: string | null }): string | null =>
  GAME_VENUE_OVERRIDES[g.game_id] ?? g.stadium_id;

/**
 * Does the weather reach the field? Domes never; a retractable roof only when nflverse calls it open (a roof not
 * called yet counts as closed); open-air stadiums always, unless nflverse lists the game under a dome (a temporary
 * cover). An unknown stadium: by nflverse's roof, outdoors when it gives none.
 */
export function weatherReachesField(stadiumId: string | null, roof: string | null): boolean {
  const s = stadiumId ? NFL_STADIUMS[stadiumId] : undefined;
  if (s?.roof === "dome") return false;
  if (s?.roof === "retractable") return roof === "open";
  return roof !== "dome" && roof !== "closed";
}

/**
 * Is the game played indoors (the team layer's "dome or closed roof")? By nflverse's roof once it gives one: "dome"
 * or "closed". Before that (nflverse leaves a retractable roof blank until the game) by the stadium's build: a dome,
 * or a retractable roof, read as closed like its weather is (the user, 12/23: "if the weather is bad they will
 * always keep the roof closed"; 64 of 74 called roofs at the five retractable stadiums were closed, 2024–2026).
 * Until 12/23 a roof not called yet read as outdoors, so those games had no weather but no indoor lift either.
 */
export function playedIndoors(stadiumId: string | null, roof: string | null): boolean {
  if (roof) return roof === "dome" || roof === "closed";
  const build = stadiumId ? NFL_STADIUMS[stadiumId]?.roof : undefined;
  return build === "dome" || build === "retractable";
}
