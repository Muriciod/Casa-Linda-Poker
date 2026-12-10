export type GameMode = "chips" | "cash" | "temporary";

export const gameMode = (mode?: GameMode): GameMode => mode ?? "chips";

export const modeLabels: Record<GameMode, string> = {
  chips: "Fichas",
  cash: "CASHGAME · real",
  temporary: "Temporal · sin historial",
};

export const amountUnit = (mode?: GameMode) => gameMode(mode) === "chips" ? "fichas" : "Gs.";

export const formatNumber = (value: number) =>
  String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

export const formatAmount = (value: number, mode?: GameMode) =>
  `${formatNumber(value)} ${amountUnit(mode)}`;

export const formatSignedAmount = (value: number | null, mode?: GameMode) =>
  value === null ? "—" : `${value > 0 ? "+" : ""}${formatAmount(value, mode)}`;

export function formatCompactAmount(value: number, mode?: GameMode) {
  if (Math.abs(value) < 1000) return formatAmount(value, mode);
  const unit = amountUnit(mode);
  if (Math.abs(value) < 1000000) return `${Math.round(value / 1000)} k ${unit}`;
  return `${(value / 1000000).toFixed(value % 1000000 ? 1 : 0).replace(".", ",")} M ${unit}`;
}

export const formatBlinds = (blinds: string, mode?: GameMode) =>
  blinds ? `${blinds} ${amountUnit(mode)}` : "No registradas";
