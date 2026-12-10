const screens = {
  home: "inicio",
  live: "en-vivo",
  cashout: "caja",
  history: "historial",
  stats: "estadisticas",
  calculator: "calculadora-fichas",
  sidepots: "side-pots",
} as const;

export type ClubView = keyof typeof screens | "summary" | "invalid";
export type ClubRoute =
  | { view: keyof typeof screens; id?: string }
  | { view: "summary"; id: string }
  | { view: "invalid"; id?: never };

export function readClubRoute(search: string): ClubRoute {
  const params = new URLSearchParams(search);
  const results = params.getAll("partida");
  const profiles = params.getAll("jugador");
  const pages = params.getAll("vista");
  if (results.length + profiles.length + pages.length > 1) return { view: "invalid" };
  if (results.length) return results[0] ? { view: "summary", id: results[0] } : { view: "invalid" };
  if (profiles.length) return profiles[0] ? { view: "stats", id: profiles[0] } : { view: "invalid" };
  if (!pages.length) return { view: "home" };
  const view = (Object.keys(screens) as (keyof typeof screens)[]).find(key => screens[key] === pages[0]);
  const id = (view === "live" || view === "cashout") ? params.get("mesa") || undefined : undefined;
  return view ? { view, id } : { view: "invalid" };
}

export function clubHref(route: Exclude<ClubRoute, { view: "invalid" }>): string {
  if (route.view === "home") return "/";
  const params = new URLSearchParams();
  if (route.view === "summary") params.set("partida", route.id);
  else if (route.view === "stats" && route.id) params.set("jugador", route.id);
  else {
    params.set("vista", screens[route.view]);
    if ((route.view === "live" || route.view === "cashout") && route.id) params.set("mesa", route.id);
  }
  return `/?${params}`;
}
