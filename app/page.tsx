"use client";

import { dismissPanel, MotionList, MotionNumber, transitionScreen } from "./motion";
import { useConfirmation } from "./ConfirmationProvider";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Image from "next/image";
import PokerTable from "./PokerTable";
import { deferredSection } from "./deferred-section";
import ElapsedTime, { duration } from "./ElapsedTime";
import ParticipantEditor from "./ParticipantEditor";
import { rosterCountsForMode } from "../lib/roster-session-counts";
import { editParticipant } from "../lib/player-edit";
import StakeFields from "./StakeFields";
import { calculateGameStakes, type EntryCurrency, type BuyInBB } from "../lib/game-stakes";
import { buildPlayerProfiles, profileLinkKey, type StatisticsFilter } from "../lib/player-statistics";
import { amountUnit, formatAmount, formatBlinds, formatCompactAmount, formatSignedAmount, gameMode, modeLabels, type GameMode } from "../lib/game-format";
import { clubHref, readClubRoute, type ClubView as View } from "../lib/club-routes";
import { readClubAccess, rememberClubAccess, useClubNavigation } from "./useClubNavigation";
import { copyText } from "../lib/share";
import SummaryActions from "./SummaryActions";

type MovementType = "buyin" | "rebuy";
const PlayerStatistics = deferredSection("estadísticas", () => import("./PlayerStatistics"));
const AdminNotes = deferredSection("las notas", () => import("./AdminNotes"));
const ChipCalculator = deferredSection("la calculadora de fichas", () => import("./ChipCalculator"));
const SidePotCalculator = deferredSection("la calculadora de side pots", () => import("./SidePotCalculator"));
const Transfers = deferredSection("las transferencias", () => import("./PaymentTools"));

type GameStatus = "active" | "finalized";
type AccessMode = "entry" | "viewer" | "admin";
type ModalName = "new-game" | "add-player" | "amount" | "edit-movement" | "close-warning" | "login" | "setup" | "settings" | "delete-game" | "change-mode" | "edit-player" | "transfers" | null;

type Movement = { id: string; type: MovementType; amount: number; createdAt: string };
type Player = { id: string; name: string; statisticsName?: string; statisticsNickname?: string; nickname?: string; avatar: string; movements: Movement[]; cashOut: number | null; legacyResult?: number };
type Game = {
  inputCurrency?: EntryCurrency; inputBuyIn?: number; exchangeRate?: number; buyInBB?: BuyInBB; smallBlind?: number; bigBlind?: number;
  mode?: GameMode; id: string; name: string; currency: "PYG"; standardBuyIn: number; startingChips: number; blinds: string; notes: string;
  startedAt: string; endedAt: string | null; status: GameStatus; players: Player[]; legacy?: boolean; sheetColumn?: number | null;
};
type RosterEntry = { id: string; name: string; nickname?: string; kind: "permanente" | "temporal"; active?: number | boolean; avatarKey?: string; avatarUrl?: string; createdAt?: string };
type UndoAction = { gameId: string; playerId: string; movement: Movement } | null;

const makeMovement = (id: string, type: MovementType, amount: number, createdAt: string): Movement => ({ id, type, amount, createdAt });
const emptyGame: Game = { id: "empty", name: "Sin partidas", currency: "PYG", standardBuyIn: 0, startingChips: 0, blinds: "", notes: "", startedAt: "1970-01-01T00:00:00Z", endedAt: null, status: "finalized", players: [] };
const validAmount = (amount: number, minimum = 1) => Number.isSafeInteger(amount) && amount >= minimum;

const sessionDateFormat = new Intl.DateTimeFormat("es-PY", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Asuncion" });
const resultDateFormat = new Intl.DateTimeFormat("es-PY", { dateStyle: "medium", timeZone: "America/Asuncion" });
const dateParts = (value: string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { day: "—", month: "", hour: "", minute: "", dayPeriod: "" };
  return Object.fromEntries(sessionDateFormat.formatToParts(date).map(part => [part.type, part.value.replace(/[\u00a0\u202f]/g, " ")]));
};
const updateDate = (value?: string) => value && (value.includes("T") ? value : value.replace(" ", "T") + "Z");
const time = (value: string) => { const parts = dateParts(value); return parts.hour ? `${parts.hour}:${parts.minute}${parts.dayPeriod ? ` ${parts.dayPeriod}` : ""}` : "—"; };
const dateTime = (value: string) => { const parts = dateParts(value); return parts.hour ? `${parts.day} ${parts.month} · ${time(value)}` : "Fecha no disponible"; };
const invested = (player: Player) => player.movements.reduce((sum, movement) => sum + movement.amount, 0);
const result = (player: Player) => typeof player.legacyResult === "number" ? player.legacyResult : (player.cashOut ?? 0) - invested(player);
const uid = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const fixText = (value: string) => String(value ?? "")
  .replaceAll("Ã¡", "á").replaceAll("Ã©", "é").replaceAll("Ã­", "í").replaceAll("Ã³", "ó")
  .replaceAll("Ãº", "ú").replaceAll("Ã±", "ñ").replaceAll("Ã", "Á").replaceAll("Ã‰", "É")
  .replaceAll("Ã", "Í").replaceAll("Ã“", "Ó").replaceAll("Ãš", "Ú").replaceAll("Ã‘", "Ñ").replaceAll("Â", "");
const normalizedName = (value: string) => fixText(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const buyInLabel = (value: number) => value >= 1000000
  ? `${(value / 1000000).toFixed(value % 1000000 ? 1 : 0).replace(".", ",")}M`
  : value >= 1000 ? `${Math.round(value / 1000)}K` : String(Math.round(value));
const cleanGame = (game: Game): Game => ({
  ...game,
  name: fixText(game.name),
  blinds: fixText(game.blinds),
  notes: fixText(game.notes),
  startingChips: Number(game.startingChips || 0),
  players: (game.players ?? []).map((player) => ({ ...player, name: fixText(player.name), nickname: fixText(player.nickname ?? ""), avatar: player.avatar || fixText(player.nickname || player.name).slice(0, 1).toUpperCase() })),
});
const cleanRosterEntry = (player: RosterEntry): RosterEntry => ({ ...player, name: fixText(player.name), nickname: fixText(player.nickname ?? "") });
const rosterMatchesPlayer = (entry: RosterEntry, player: Player) => entry.id === player.id
  || normalizedName(entry.nickname || entry.name) === normalizedName(player.nickname || player.name)
  || normalizedName(entry.name) === normalizedName(player.name);

async function optimizeProfilePhoto(photo: File) {
  const objectUrl = URL.createObjectURL(photo);
  try {
    const image = document.createElement("img");
    image.src = objectUrl;
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("No se pudo leer la imagen")); });

    const render = (maxSide: number, quality: number) => new Promise<Blob>((resolve, reject) => {
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) return reject(new Error("No se pudo preparar la imagen"));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("No se pudo comprimir la imagen")), "image/webp", quality);
    });

    let optimized = await render(720, 0.82);
    if (optimized.size > 820 * 1024) optimized = await render(560, 0.7);
    if (optimized.size > 820 * 1024) optimized = await render(420, 0.58);
    return new File([optimized], `perfil-${Date.now()}.webp`, { type: "image/webp" });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const iconPaths: Record<string, React.ReactNode> = {
    edit: <><path d="m4 16 11-11 4 4L8 20l-5 1 1-5Zm9-9 4 4"/></>,
    menu: <><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></>,
    players: <><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m0-15a3 3 0 0 1 0 6m3 3a5 5 0 0 1 3 5"/></>,
    settings: <><path d="M3 6h6m5 0h7M3 17h11m5 0h2"/><circle cx="11" cy="6" r="2.5"/><circle cx="16" cy="17" r="2.5"/></>,
    live: <><rect x="2.5" y="5" width="19" height="14" rx="7"/><path d="M7 9h10M7 15h10"/></>,
    trophy: <><path d="M7 3h10v5a5 5 0 0 1-10 0V3Zm-1 2H3v2a4 4 0 0 0 5 4m10-6h3v2a4 4 0 0 1-5 4m-4 2v6m-4 2h8"/></>,
    home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h5v-5h4v5h5V9"/></>,
    chips: <><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v5c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 11v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5"/></>,
    pots: <><ellipse cx="8" cy="6" rx="5" ry="2.5"/><path d="M3 6v5c0 1.4 2.2 2.5 5 2.5M8 11v6c0 1.7 3 3 6.5 3s6.5-1.3 6.5-3v-6"/><ellipse cx="14.5" cy="11" rx="6.5" ry="3"/></>,
    cashout: <><rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18m-6 5h3"/></>,
    history: <><path d="M3 12a9 9 0 1 1 2.6 6.4M3 7v5h5"/><path d="M12 7v5l3 2"/></>,
    stats: <><path d="M4 4v16h16M8 15l4-4 3 2 5-6"/><path d="M16 7h4v4"/></>,
    search: <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></>,
    clock: <><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></>,
    eye: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
    lock: <><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V8a4 4 0 0 1 8 0v2m-4 4v2"/></>,
    exit: <><path d="M10 4H5v16h5m4-12 4 4-4 4m-5-4h9"/></>,
    add: <path d="M12 5v14M5 12h14"/>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    undo: <path d="M8 5 3 10l5 5M3 10h12a5 5 0 0 1 0 10h-3"/>,
    trash: <><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></>,
    download: <path d="M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3"/>,
    share: <path d="M14 5h5v5m0-5-9 9m2-7H5v13h13v-7"/>,
  };
function ToolArtwork({ pots = false }: { pots?: boolean }) {
  return <span aria-hidden="true" className={`tool-art ${pots ? "pot-art" : "chip-art"}`}>
    <i className="table-rail" /><i className="table-line" />
    <i className="token token-back" /><i className="token token-mid" /><i className="token token-front" />
  </span>;
}

function AppIcon({ name }: { name: string }) {
  if (iconPaths[name]) return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: "middle", flexShrink: 0 }}>{iconPaths[name]}</svg>;
  const suits: Record<string, string> = { live: "♠", menu: "•••", trophy: "♛", players: "♣", settings: "⚙" };
  return <span aria-hidden="true">{suits[name] ?? "•"}</span>;
}

export default function Home() {
  const ask = useConfirmation();
  const [editPlayerId, setEditPlayerId] = useState<string | null>(null);
  const [editingPlayer, setEditingPlayer] = useState(false);
  const [games, setGames] = useState<Game[]>([]);
  const [publishedGames, setPublishedGames] = useState<Game[]>([]);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [accessMode, setAccessMode] = useState<AccessMode>("entry");
  const [auth, setAuth] = useState({ authenticated: false, username: "", setupRequired: false });
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("inversion");
  const [menuPlayerId, setMenuPlayerId] = useState<string | null>(null);
  const [toast, setToast] = useState<{message:string; tone:"success"|"warning"|"error"|"info"; id:number} | null>(null);
  const [undoAction, setUndoAction] = useState<UndoAction>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "pending">("saved");
  const [loaded, setLoaded] = useState(false);
  const [dataError, setDataError] = useState(false);
  const [gamesLoaded, setGamesLoaded] = useState(false);
  const [gameReadError, setGameReadError] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Record<string, string>>({});
  const [expired, setExpired] = useState(false);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [addingPlayer, setAddingPlayer] = useState(false);
  const addingPlayerRef = useRef(false);
  const [deletingGame, setDeletingGame] = useState(false);
  const deletingIds = useRef(new Set<string>());
  const savedGames = useRef(new Map<string, Game>());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [modal, setModal] = useState<ModalName>(null);
  const [amountTarget, setAmountTarget] = useState<{ playerId: string; type: MovementType } | null>(null);
  const [editingMovement, setEditingMovement] = useState<{ playerId: string; movement: Movement } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Game | null>(null);
  const [customAmount, setCustomAmount] = useState(500000);
  const [newGameMode, setNewGameMode] = useState<GameMode>("chips");
  const [targetGameMode, setTargetGameMode] = useState<GameMode>("chips");
  const [changingMode, setChangingMode] = useState(false);
  const changingModeRef = useRef(false);
  const [finalizing, setFinalizing] = useState(false);
  const finalizingRef = useRef(false);
  const saveInFlight = useRef<Promise<void>>(Promise.resolve());
  const [statsFilter, setStatsFilter] = useState<StatisticsFilter>({ mode: "chips", from: "", to: "" });
  const [newGameBuyIn, setNewGameBuyIn] = useState("500000");
  const [newGameCurrency, setNewGameCurrency] = useState<EntryCurrency>("PYG");
  const [newGameBuyInBB, setNewGameBuyInBB] = useState<BuyInBB>(100);
  const [newGameName, setNewGameName] = useState<string | null>(null);
  const [playerChoice, setPlayerChoice] = useState("__new");
  const [rosterSearch, setRosterSearch] = useState("");
  const [playerKind, setPlayerKind] = useState<"temporal" | "permanente">("temporal");
  const [connectingSheets, setConnectingSheets] = useState(false);
  const [formError, setFormError] = useState("");

  const resetRouteControls = useCallback(() => {
    setModal(null);
    setCopyFallback(null);
    setSearch("");
    setMenuPlayerId(null);
  }, []);
  const { route, go, archive, updateArchive, fromProfile } = useClubNavigation(gamesLoaded && accessMode !== "entry", resetRouteControls);
  const { mode: archiveMode, search: historySearch } = archive;
  const canEdit = accessMode === "admin" && auth.authenticated && gamesLoaded;
  const workingGames = useMemo(() => games.filter(game => game.mode !== "temporary"), [games]);
  const publicGames = canEdit ? workingGames : publishedGames;
  const visibleGames = canEdit ? games : publicGames;
  const archiveGames = useMemo(() => publicGames.filter(game => gameMode(game.mode) === archiveMode), [publicGames, archiveMode]);
  const archivedGames = useMemo(() => { const query = normalizedName(historySearch); return query ? archiveGames.filter(game => normalizedName(game.name).includes(query)) : archiveGames; }, [archiveGames, historySearch]);
  const liveGame = visibleGames.find(game => game.status === "active");
  const savedSessions = useMemo(() => publicGames.filter(game => game.status === "finalized"), [publicGames]);
  const finishedAt = (game: Game) => Date.parse(game.endedAt || "") || Date.parse(game.startedAt) || 0;
  const latestResult = savedSessions.reduce<Game | undefined>((latest, game) =>
    !latest || finishedAt(game) > finishedAt(latest) ? game : latest, undefined);
  const temporaryGames = useMemo(() => games.filter(game => game.mode === "temporary"), [games]);
  const view = route.view === "cashout" && !canEdit ? "live" : route.view;
  const selectedGame = visibleGames.find(game => game.id === route.id);
  const tableGame = route.id ? selectedGame : liveGame;
  const activeGame = (view === "summary" ? selectedGame?.status === "finalized" && selectedGame
    : (view === "live" || view === "cashout") && tableGame?.status === "active" && tableGame) || emptyGame;
  const pendingCashOuts = activeGame.players.filter(player => player.cashOut === null).length;
  const activeMode = gameMode(activeGame.mode);
  const money = (value: number) => formatAmount(value, activeMode);

  const enter = useCallback((access: AccessMode) => {
    rememberClubAccess(access);
    setAccessMode(access);
  }, []);

  const expireSession = useCallback(() => {
    setAuth(current => ({ ...current, authenticated: false, username: "" }));
    enter("viewer");
    setExpired(true);
    setModal(null);
    setUndoAction(null);
  }, [enter]);

  const applyGames = useCallback((payload: { games?: Game[]; updatedAt?: Record<string, string> }, publicOnly = false) => {
    const cleaned = (payload.games ?? []).map(cleanGame);
    setPublishedGames(previous => JSON.stringify(previous) === JSON.stringify(cleaned) ? previous : cleaned);
    if (!publicOnly) {
      savedGames.current = new Map(cleaned.map(game => [game.id, game]));
      setGames(current => [...current.filter(game => game.mode === "temporary"), ...cleaned]);
    }
    setUpdatedAt(payload.updatedAt ?? {});
    setGameReadError(false);
    setGamesLoaded(true);
  }, []);

  const refreshGeneration = useRef(0);
  const loadData = useCallback(async ({ restoreAccess = false, publicOnly = false, signal }: { restoreAccess?: boolean; publicOnly?: boolean; signal?: AbortSignal } = {}) => {
    const generation = ++refreshGeneration.current;
    const responses = await Promise.allSettled([
      fetch("/api/auth", { cache: "no-store", signal }),
      fetch("/api/games", { cache: "no-store", signal }),
      fetch("/api/roster", { cache: "no-store", signal }),
    ]);
    if (signal?.aborted || refreshGeneration.current !== generation) return;
    async function read(index: number) {
      const outcome = responses[index];
      if (outcome.status !== "fulfilled" || !outcome.value.ok) return null;
      return outcome.value.json().catch(() => null);
    }
    const [accessData, gameData, rosterData] = await Promise.all([read(0), read(1), read(2)]);
    if (signal?.aborted || refreshGeneration.current !== generation) return;
    if (accessData) {
      setAuth({ authenticated: Boolean(accessData.authenticated), username: accessData.username ?? "", setupRequired: Boolean(accessData.setupRequired) });
      if (readClubAccess() === "admin") {
        if (!accessData.authenticated) expireSession();
        else if (restoreAccess && gameData) enter("admin");
      }
    }
    if (gameData) applyGames(gameData, publicOnly);
    else setGameReadError(true);
    if (rosterData) setRoster((rosterData.roster ?? []).map(cleanRosterEntry));
    setDataError(!accessData || !gameData || !rosterData);
    setLoaded(true);
    return Boolean(gameData);
  }, [applyGames, enter, expireSession]);

  useEffect(() => {
    const controller = new AbortController();
    const kickoff = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const remembered = readClubAccess();
      const destination = readClubRoute(window.location.search);
      if (destination.view === "stats" && destination.id) setStatsFilter({ mode: "all", from: "", to: "" });
      if (params.has("setup")) {
        rememberClubAccess("entry");
        setModal("setup");
      } else if (remembered === "viewer" || (remembered !== "admin" && destination.view !== "home")) {
        enter("viewer");
      } else if (remembered === "admin") {
        // Read-only while the existing cookie is checked by the server.
        setAccessMode("viewer");
      }
      void loadData({ restoreAccess: true, signal: controller.signal });
    }, 0);
    return () => {
      controller.abort();
      window.clearTimeout(kickoff);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [enter, loadData]);

  useEffect(() => {
    if (!loaded || accessMode === "entry") return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      const generation = refreshGeneration.current;
      pending = true;
      try {
        const response = await fetch(canEdit ? "/api/auth" : "/api/games", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("No se pudo actualizar");
        const payload = await response.json();
        if (controller.signal.aborted || refreshGeneration.current !== generation) return;
        if (canEdit) {
          if (!payload.authenticated) expireSession();
        } else applyGames(payload, true);
      } catch {
        if (!canEdit && !controller.signal.aborted && refreshGeneration.current === generation) setGameReadError(true);
      } finally { pending = false; }
    }
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [accessMode, applyGames, canEdit, expireSession, loaded]);

  const persistGames = useCallback((snapshot: Game[]) => {
    const task = saveInFlight.current.catch(() => undefined).then(async () => {
      const changed = snapshot.filter((game) => game.mode !== "temporary" && !deletingIds.current.has(game.id) && savedGames.current.get(game.id) !== game);
      if (!changed.length) { setSaveState("saved"); return; }
      setSaveState("saving");
      const response = await fetch("/api/games", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ games: changed }) });
      if (!response.ok) {
        if (response.status === 401) expireSession();
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || "No se pudieron guardar los últimos cambios");
      }
      changed.forEach(game => savedGames.current.set(game.id, game));
      setPublishedGames([...savedGames.current.values()]);
      setSaveState("saved");
    }).catch((error) => { setSaveState("pending"); throw error; });
    saveInFlight.current = task;
    return task;
  }, [expireSession]);

  useEffect(() => {
    if (!loaded || !canEdit || changingMode || deletingGame || finalizing) return;
    const timeout = window.setTimeout(() => {
      if (!changingModeRef.current && !finalizingRef.current) persistGames(games).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timeout);
  }, [games, loaded, canEdit, changingMode, deletingGame, finalizing, persistGames]);

  const movements = activeGame.players.flatMap(player => player.movements);
  const totals = {
    players: activeGame.players.length,
    buyIns: movements.filter(movement => movement.type === "buyin").length,
    rebuys: movements.filter(movement => movement.type === "rebuy").length,
    entered: movements.reduce((sum, movement) => sum + movement.amount, 0),
    cashOuts: activeGame.players.reduce((sum, player) => sum + (player.cashOut ?? 0), 0),
  };

  const sortedPlayers = activeGame.players
    .filter(player => normalizedName(`${player.name} ${player.nickname ?? ""}`).includes(normalizedName(search)))
    .sort((a, b) => sortBy === "nombre" ? a.name.localeCompare(b.name) : sortBy === "menor" ? invested(a) - invested(b) : sortBy === "recompras" ? b.movements.filter(m => m.type === "rebuy").length - a.movements.filter(m => m.type === "rebuy").length : invested(b) - invested(a));
  const recentMovements = activeGame.players
    .flatMap(player => player.movements.map(movement => ({ ...movement, playerName: player.nickname || player.name })))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 5);
  const rosterSessionCounts = modal === "add-player" ? rosterCountsForMode(roster, games, activeGame.mode, normalizedName) : new Map<string, number>();
  const availableRoster = (activeGame.mode === "temporary" ? [] : roster)
    .filter(entry => !activeGame.players.some(player => rosterMatchesPlayer(entry, player)))
    .sort((a, b) => (rosterSessionCounts.get(b.id) ?? 0) - (rosterSessionCounts.get(a.id) ?? 0) || (a.nickname || a.name).localeCompare(b.nickname || b.name));
  const filteredAvailableRoster = modal === "add-player" ? availableRoster.filter(entry => normalizedName(`${entry.name} ${entry.nickname ?? ""}`).includes(normalizedName(rosterSearch))) : [];
  const nextSessionNumber = useMemo(() => Math.max(0, ...games.filter((game) => gameMode(game.mode) === newGameMode).map((game) => Number(fixText(game.name).match(/(?:Sesión|CASHGAME)\s*#?(\d+)/i)?.[1] ?? 0))) + 1, [games, newGameMode]);

  const newGameStakes = calculateGameStakes(Number(newGameBuyIn), newGameCurrency, newGameBuyInBB);
  const stackLabel = newGameStakes ? ` (${buyInLabel(newGameStakes.standardBuyIn)})` : "";
  const defaultGameName = newGameMode === "temporary" ? `Mesa temporal${stackLabel}` : `${newGameMode === "cash" ? "CASHGAME" : "Sesión"} ${nextSessionNumber}${stackLabel}`;

  const markGameUpdated = (id: string) => setUpdatedAt(current => ({ ...current, [id]: new Date().toISOString() }));
  const updateActiveGame = (updater: (game: Game) => Game) => {
    if (!canEdit || finalizingRef.current) return;
    markGameUpdated(activeGame.id);
    setGames((current) => current.map((game) => game.id === activeGame.id ? updater(game) : game));
  };
  const showToast = (message: string, tone: "success"|"warning"|"error"|"info" = "success") => {
    setToast(previous => ({message, tone, id: (previous?.id ?? 0) + 1}));
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  };
  const openNewGame = () => {
    const buyIn = 500000;
    setNewGameMode("chips");
    setNewGameBuyIn(String(buyIn));
    setNewGameCurrency("PYG"); setNewGameBuyInBB(100); setFormError("");
    setNewGameName(null);
    setModal("new-game");
  };
  const openAddPlayer = () => {
    setRosterSearch("");
    setPlayerChoice(activeGame.mode === "temporary" ? "__new" : availableRoster[0]?.id ?? "__new");
    setFormError("");
    setModal("add-player");
  };
  const temporaryPlayerIds = useMemo(() => new Set(games.filter((game) => game.mode === "temporary").flatMap((game) => game.players.map((player) => player.id))), [games]);
  const rosterById = useMemo(() => new Map(roster.map((entry) => [entry.id, entry])), [roster]);
  const avatarUrlForPlayer = (player: Player) => temporaryPlayerIds.has(player.id) ? undefined : (rosterById.get(player.id) ?? roster.find((entry) => rosterMatchesPlayer(entry, player)))?.avatarUrl;

  const addMovement = (playerId: string, type: MovementType, amount = activeGame.standardBuyIn) => {
    if (!canEdit || activeGame.status !== "active" || !validAmount(amount)) return false;
    const movement = makeMovement(uid(), type, amount, new Date().toISOString());
    updateActiveGame((game) => ({ ...game, players: game.players.map((player) => player.id === playerId ? { ...player, movements: [...player.movements, movement] } : player) }));
    const player = activeGame.players.find((item) => item.id === playerId);
    setUndoAction({ gameId: activeGame.id, playerId, movement });
    showToast(`${type === "rebuy" ? "Recompra" : "Buy-in"} de ${money(amount)} · ${player?.nickname || player?.name}`);
    return true;
  };
  const undoLast = () => {
    if (!undoAction || !canEdit || !games.some((game) => game.id === undoAction.gameId && game.status === "active")) return;
    setGames((current) => current.map((game) => game.id === undoAction.gameId ? { ...game, players: game.players.map((player) => player.id === undoAction.playerId ? { ...player, movements: player.movements.filter((movement) => movement.id !== undoAction.movement.id) } : player) } : game));
    markGameUpdated(undoAction.gameId);
    setUndoAction(null); showToast("Última acción deshecha");
  };
  const openAmount = (playerId: string, type: MovementType) => { if (!canEdit) return; setAmountTarget({ playerId, type }); setCustomAmount(activeGame.standardBuyIn); setModal("amount"); };
  const editMovement = (playerId: string, movement: Movement) => { if (!canEdit) return; setEditingMovement({ playerId, movement }); setCustomAmount(movement.amount); setModal("edit-movement"); };
  const saveEditedMovement = () => {
    if (!editingMovement || !validAmount(customAmount) || !canEdit || activeGame.status !== "active") return;
    updateActiveGame((game) => ({ ...game, players: game.players.map((player) => player.id === editingMovement.playerId ? { ...player, movements: player.movements.map((movement) => movement.id === editingMovement.movement.id ? { ...movement, amount: customAmount } : movement) } : player) }));
    setModal(null); showToast("Movimiento corregido");
  };
  const deleteMovement = async () => {
    if (!editingMovement || !canEdit || !await ask("¿Eliminar este movimiento definitivamente?", "Eliminar movimiento", true)) return;
    updateActiveGame((game) => ({ ...game, players: game.players.map((player) => player.id === editingMovement.playerId ? { ...player, movements: player.movements.filter((movement) => movement.id !== editingMovement.movement.id) } : player) }));
    setModal(null); showToast("Movimiento eliminado");
  };
  const setCashOut = (playerId: string, value: number | null) => {
    if (activeGame.status !== "active" || (value !== null && !validAmount(value, 0))) return;
    updateActiveGame((game) => ({ ...game, players: game.players.map((player) => player.id === playerId ? { ...player, cashOut: value } : player) }));
  };
  const finalizeGame = async () => {
    if (!canEdit || activeGame.status !== "active" || !activeGame.players.length || pendingCashOuts || finalizingRef.current) return;
    finalizingRef.current = true;
    setFinalizing(true);
    const closed: Game = { ...activeGame, status: "finalized", endedAt: new Date().toISOString() };
    try {
      if (closed.mode !== "temporary") await persistGames(games.map(game => game.id === closed.id ? closed : game));
      setGames(current => current.map(game => game.id === closed.id ? closed : game));
      markGameUpdated(closed.id);
      setUndoAction(null); setModal(null); go({ view: "summary", id: closed.id });
      showToast(closed.mode === "temporary" ? "Cálculo finalizado · sin guardar" : "Partida finalizada");
    } catch {
      showToast("No se pudo confirmar el cierre. Volvé a intentarlo.", "error");
    } finally {
      finalizingRef.current = false;
      setFinalizing(false);
    }
  };
  const requestFinalize = () => {
    if (!activeGame.players.length || pendingCashOuts) return;
    if (totals.entered !== totals.cashOuts) return setModal("close-warning");
    finalizeGame();
  };
  const reopenGame = () => { if (!canEdit) return; updateActiveGame((game) => ({ ...game, status: "active", endedAt: null })); go({ view: "cashout", id: activeGame.id }); showToast("Partida reabierta para correcciones"); };

  const createGame = (form: HTMLFormElement) => {
    if (!canEdit) return;
    const data = new FormData(form);
    const stakes = calculateGameStakes(Number(data.get("buyin")), newGameMode === "chips" ? "PYG" : String(data.get("currency")) as EntryCurrency, Number(data.get("buyInBB")) as BuyInBB);
    if (!stakes) { setFormError("Revisá el buy-in, la moneda y las ciegas antes de crear la partida."); return; }
    const { standardBuyIn } = stakes;
    const game: Game = { mode: newGameMode, id: uid(), name: fixText(String(data.get("name") || `Sesión ${nextSessionNumber} (${buyInLabel(standardBuyIn)})`)), ...stakes, startingChips: 0, notes: fixText(String(data.get("notes") || "")), startedAt: new Date().toISOString(), endedAt: null, status: "active", players: [] };
    setGames(current => [game, ...current]);
    markGameUpdated(game.id);
    go({ view: "live", id: game.id }); setModal(null); showToast("Nueva partida creada");
  };

  const openChangeMode = () => {
    setTargetGameMode(gameMode(activeGame.mode)); setFormError(""); setModal("change-mode");
  };
  const changeGameMode = async () => {
    const from = gameMode(activeGame.mode);
    if (!canEdit || changingModeRef.current || from === targetGameMode) return;
    changingModeRef.current = true; setChangingMode(true); setFormError("");
    try {
      await saveInFlight.current.catch(() => undefined);
      // Flush debounced cash-outs and edits before moving the server's authoritative copy.
      await persistGames(games);
      const response = await fetch("/api/games", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: activeGame.id, from, mode: targetGameMode, ...(from === "temporary" ? { game: activeGame } : {}) }) });
      const payload = await response.json() as { game?: Game; error?: string; sheetsPending?: boolean };
      if (!response.ok || !payload.game) throw new Error(payload.error || "No se pudo cambiar el tipo");
      const moved = targetGameMode === "temporary" ? { ...payload.game, players: payload.game.players.map((player) => ({ ...player, id: uid() })) } : payload.game;
      if (targetGameMode === "temporary") savedGames.current.delete(moved.id);
      else savedGames.current.set(moved.id, moved);
      setPublishedGames([...savedGames.current.values()]);
      setGames((current) => current.map((game) => game.id === moved.id ? moved : game));
      markGameUpdated(moved.id);
      setUndoAction(null); setModal(null);
      showToast(payload.sheetsPending ? "Tipo actualizado · sincronización con Sheets pendiente" : `Partida cambiada a ${modeLabels[targetGameMode]}`, payload.sheetsPending ? "warning" : "success");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "No se pudo cambiar el tipo");
    } finally { changingModeRef.current = false; setChangingMode(false); }
  };

  const correctPlayer = async (action: string, value: string) => {
    if (!canEdit || !editPlayerId || changingModeRef.current) return;
    changingModeRef.current = true; setChangingMode(true); setEditingPlayer(true);
    try {
      let updated: Game;
      if (activeGame.mode === "temporary") updated = editParticipant(activeGame, action, editPlayerId, {name:value});
      else {
        await persistGames(games);
        const latestResponse = await fetch("/api/games", {cache:"no-store"});
        if (!latestResponse.ok) throw new Error("No se pudo comprobar el estado de la mesa.");
        const latest = (await latestResponse.json()).games.find((g:Game)=>g.id===activeGame.id);
        if (!latest || JSON.stringify(cleanGame(latest)) !== JSON.stringify(activeGame)) throw new Error("La mesa cambió. Recargá antes de corregirla.");
        const response = await fetch("/api/participants", {method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({gameId:activeGame.id,playerId:editPlayerId,action,targetId:value,name:value,expected:JSON.stringify(latest)})});
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No se pudo guardar.");
        updated = data.game;
      }
      setGames(current=>current.map(game=>game.id===updated.id?updated:game));
      markGameUpdated(updated.id);
      setUndoAction(null); setMenuPlayerId(null); setModal(null); setEditPlayerId(null);
      showToast("Participación corregida.");
    } finally { changingModeRef.current=false; setChangingMode(false); setEditingPlayer(false); }
  };

  const uploadAvatar = async (player: RosterEntry, photo: File) => {
    if (!canEdit) return;
    try {
      showToast("Preparando la foto…", "info");
      const optimizedPhoto = await optimizeProfilePhoto(photo);
      const form = new FormData(); form.set("playerId", player.id); form.set("photo", optimizedPhoto);
      const response = await fetch("/api/avatars", { method: "POST", body: form });
      const payload = await response.json().catch(() => ({ error: response.status === 413 ? "La foto sigue siendo demasiado pesada" : "El servidor no pudo procesar la foto" })) as { avatarKey?: string; avatarUrl?: string; error?: string };
      if (!response.ok || !payload.avatarUrl) return showToast(payload.error || "No se pudo guardar la foto", "error");
      setRoster((current) => current.map((entry) => entry.id === player.id ? { ...entry, avatarKey: payload.avatarKey, avatarUrl: payload.avatarUrl } : entry));
      showToast(`Foto de ${player.nickname || player.name} actualizada`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "No se pudo preparar la foto", "error");
    }
  };

  const addPlayer = async (form: HTMLFormElement) => {
    if (!canEdit || activeGame.status !== "active" || addingPlayerRef.current) return;
    const data = new FormData(form);
    const amount = Number(data.get("buyin"));
    if (!validAmount(amount)) return setFormError("Ingresá un buy-in entero mayor a cero.");
    const selected = activeGame.mode === "temporary" ? undefined : availableRoster.find((entry) => entry.id === playerChoice);
    let entry = selected;
    const name = String(data.get("name") || "").trim();
    const nickname = String(data.get("nickname") || "").trim();
    if (!entry && !name) return setFormError("Escribí el nombre del jugador.");
    addingPlayerRef.current = true; setAddingPlayer(true); setFormError("");
    try {
      if (!entry && playerKind === "permanente" && activeGame.mode !== "temporary") {
        const response = await fetch("/api/roster", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, nickname }) });
        const payload = await response.json() as { player?: RosterEntry; error?: string };
        if (!response.ok || !payload.player) throw new Error(payload.error || "No se pudo guardar el jugador.");
        entry = cleanRosterEntry(payload.player);
        const registered = entry;
        setRoster((current) => [...current.filter((item) => item.id !== registered.id), registered].sort((a, b) => a.name.localeCompare(b.name)));
      }
      entry ??= { id: uid(), name, nickname, kind: "temporal" };
      const player: Player = { id: entry.id, name: entry.name, nickname: entry.nickname || "", avatar: (entry.nickname || entry.name).slice(0, 1).toUpperCase(), cashOut: null, movements: [makeMovement(uid(), "buyin", amount, new Date().toISOString())] };
      if (activeGame.players.some((item) => item.id === player.id)) throw new Error("Este jugador ya está en la mesa.");
      updateActiveGame((game) => game.status === "active" ? { ...game, players: [...game.players, player] } : game);
      setModal(null); showToast(`${entry.nickname || entry.name} se sumó a la mesa`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "No se pudo agregar al jugador.");
    } finally { addingPlayerRef.current = false; setAddingPlayer(false); }
  };

  const deleteGame = async () => {
    if (!deleteTarget || !canEdit || deletingIds.current.has(deleteTarget.id)) return;
    const id = deleteTarget.id;
    deletingIds.current.add(id); setDeletingGame(true); setFormError("");
    let deleted = false;
    try {
      await saveInFlight.current.catch(() => undefined);
      if (savedGames.current.has(id)) {
        const response = await fetch(`/api/games?id=${encodeURIComponent(id)}&mode=${gameMode(deleteTarget.mode)}`, { method: "DELETE" });
        if (!response.ok) throw new Error("No se pudo eliminar el historial.");
      }
      deleted = true;
      savedGames.current.delete(id);
      setPublishedGames([...savedGames.current.values()]);
      setGames((current) => current.filter((game) => game.id !== id));
      setDeleteTarget(null); setModal(null); showToast("Historial eliminado");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "No se pudo eliminar el historial.");
    } finally { if (!deleted) deletingIds.current.delete(id); setDeletingGame(false); }
  };

  const submitLogin = async (form: HTMLFormElement, setup = false) => {
    const data = new FormData(form); setFormError("");
    const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: setup ? "setup" : "login", username: data.get("username"), password: data.get("password"), setupToken: new URLSearchParams(window.location.search).get("setup") }) });
    const payload = await response.json() as { authenticated?: boolean; username?: string; error?: string };
    if (!response.ok || !payload.authenticated) return setFormError(payload.error || "No se pudo ingresar");
    const draft = expired ? games.filter(game => game.mode !== "temporary" && savedGames.current.get(game.id) !== game) : [];
    const baseline = new Map(savedGames.current);
    if (!await loadData()) {
      setFormError("No se pudo consultar el estado de las partidas. Volvé a intentar para continuar.");
      return;
    }
    const recoverable = draft.filter(game => {
      const previous = baseline.get(game.id);
      // If an existing session changed remotely or was deleted, use the server's copy.
      return JSON.stringify(previous) === JSON.stringify(savedGames.current.get(game.id));
    });
    if (recoverable.length) {
      const ids = new Set(recoverable.map(game => game.id));
      setGames(current => [...recoverable, ...current.filter(game => !ids.has(game.id))]);
    }
    setAuth({ authenticated: true, username: payload.username ?? "Administrador", setupRequired: false });
    enter("admin"); setExpired(false); setModal(null); setFormError("");
    if (setup) go({ view: "home" }, { replace: true });
    if (recoverable.length !== draft.length) showToast("Hay cambios previos sin confirmar. Se conservó la versión del servidor.", "warning");
    else showToast(setup ? "Administrador configurado" : "Sesión de administrador iniciada");
  };
  const logout = async () => {
    if (games.some((game) => game.mode === "temporary") && !await ask("¿Salir y descartar las partidas temporales?", "Salir y descartar", true)) return;
    try {
      await persistGames(games);
      const response = await fetch("/api/auth", { method: "DELETE" });
      if (!response.ok) throw new Error("No se pudo cerrar sesión.");
      setAuth((current) => ({ ...current, authenticated: false, username: "" }));
      setGames((current) => current.filter((game) => game.mode !== "temporary"));
      enter("entry"); go({ view: "home" }, { replace: true }); setUndoAction(null); setExpired(false);
    } catch { showToast("No se pudo salir. Revisá la conexión y volvé a intentar.", "error"); }
  };
  const openSettings = () => { setFormError(""); setModal("settings"); };
  const saveSettings = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    setFormError("");
    setConnectingSheets(true);
    try {
      try { await persistGames(games); } catch { return setFormError("Primero volvé a intentar guardar los cambios de la mesa."); }
      const response = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bridgeUrl: data.get("bridgeUrl"), bridgeSecret: data.get("bridgeSecret") }) });
      const payload = await response.json() as { importedGames?: number; error?: string };
      if (!response.ok) return setFormError(payload.error || "No se pudo conectar");
      await loadData();
      setModal(null);
      showToast(`Google Sheets conectado · ${payload.importedGames ?? 0} partidas importadas`);
    } catch {
      setFormError("No se pudo comprobar la conexión. Revisá la red y volvé a intentar.");
    } finally {
      setConnectingSheets(false);
    }
  };

  const copy = async (value: string, success: string) => {
    if (await copyText(value)) showToast(success);
    else setCopyFallback(value);
  };

  const shareLink = async (title: string, href: string) => {
    const url = new URL(href, window.location.origin).href;
    if (typeof navigator.share === "function") {
      try { await navigator.share({ title, url }); return; }
      catch (error) { if (error instanceof Error && error.name === "AbortError") return; }
    }
    await copy(url, "Enlace copiado");
  };

  const selectGame = (game: Game, source?: HTMLElement) => {
    transitionScreen(() => go({ view: game.status === "finalized" ? "summary" : "live", id: game.id }), source);
  };
  const openPlayerProfile = (game: Game, player: Player) => {
    const profile = buildPlayerProfiles(publicGames, roster).find(({ sessions }) =>
      sessions.some(session => session.game.id === game.id && session.player.id === player.id)
    );
    if (!profile) return;
    setStatsFilter({ mode: gameMode(game.mode) === "cash" ? "cash" : "chips", from: "", to: "" });
    transitionScreen(() => go({ view: "stats", id: profileLinkKey(profile) }));
  };
  const navigate = (target: Exclude<View, "summary" | "invalid">) => {
    const id = (target === "live" || target === "cashout") && activeGame.status === "active" ? activeGame.id : undefined;
    transitionScreen(() => go({ view: target, id }));
  };
  const navSection = view === "sidepots" ? "calculator" : view === "summary" ? (fromProfile ? "stats" : "history") : view;
  const navItems: { id: Exclude<View, "summary" | "invalid">; label: string; icon: string }[] = [
    { id: "home", label: "Inicio", icon: "home" },
    { id: "live", label: "En vivo", icon: "live" },
    ...(canEdit ? [{ id: "cashout" as const, label: "Caja", icon: "cashout" }] : []),
    { id: "history", label: "Historial", icon: "history" },
    { id: "stats", label: "Estadísticas", icon: "stats" },
    { id: "calculator", label: "Fichas", icon: "chips" },
  ];

  if (accessMode === "entry") {
    return <main className="entry-screen">
      <section className="entry-card">
        <div className="entry-brand"><span className="brand-mark brand-logo large"><Image src="/images/brand/logo-168.webp" alt="" width={56} height={56} priority unoptimized /></span><div><span>CASA LINDA</span><strong>POKER</strong></div></div>
        <div className="entry-copy"><h1>Ingresar al club</h1><p>Elegí cómo querés usar la mesa.</p></div>
        <div className="entry-options">
          <button className="access-card viewer" onClick={() => { enter("viewer"); }}><span className="access-icon"><AppIcon name="eye" /></span><span><strong>Entrar como visitante</strong><em>Historial, estadísticas y mesa en modo lectura.</em></span><b aria-hidden="true">›</b></button>
          <button className="access-card admin" onClick={() => { if (auth.authenticated) { enter("admin"); } else if (auth.setupRequired) setFormError("Abrí tu enlace privado de configuración inicial."); else { setFormError(""); setModal("login"); } }}><span className="access-icon"><AppIcon name="lock" /></span><span><strong>{auth.authenticated ? `Continuar como ${auth.username}` : "Entrar como administrador"}</strong><em>Usuario y contraseña para administrar los movimientos.</em></span><b aria-hidden="true">›</b></button>
        </div>
        {formError && !modal && <p className="entry-error">{formError}</p>}
      </section>
      {modal && <div className="modal-backdrop" data-dialog={modal}>{modal === "login" && <AuthModal setup={false} error={formError} close={() => setModal(null)} submit={submitLogin} />}{modal === "setup" && <AuthModal setup error={formError} close={() => setModal(null)} submit={submitLogin} />}</div>}
    </main>;
  }

  return <main className={`app-shell ${canEdit ? "admin-mode" : "viewer-mode"}`}>
    <aside className="sidebar">
      <button className="brand" onClick={() => navigate("home")} aria-label="Ir a Inicio"><span className="brand-mark brand-logo"><Image src="/images/brand/logo-168.webp" alt="" width={43} height={43} unoptimized /></span><span><strong>Casa Linda</strong><small>Poker</small></span></button>
      <nav className="side-nav" aria-label="Navegación principal">{navItems.map((item) => <button key={item.id} className={navSection === item.id ? "active" : ""} aria-current={view === item.id ? "page" : navSection === item.id ? "location" : undefined} onClick={() => navigate(item.id)}><AppIcon name={item.icon} /><span>{item.label}</span>{item.id === "live" && liveGame && <i />}</button>)}</nav>
      <div className="sidebar-game"><div className="eyebrow">{liveGame ? <span className="live-dot" /> : <span>♠</span>} {liveGame ? "Mesa en vivo" : "Casa Linda Poker"}</div><strong>{liveGame?.name ?? "Sin mesa activa"}</strong><span>{liveGame ? <>{liveGame.players.length} jugadores · <ElapsedTime start={liveGame.startedAt}/></> : "Historial y estadísticas del club"}</span></div>
      {canEdit ? <div className={`save-state ${saveState}`}><span />{activeGame.mode === "temporary" ? "Temporal · no se guarda" : saveState === "saved" ? "Guardado automático" : saveState === "saving" ? "Guardando cambios…" : "Guardado pendiente"}</div> : <div className="readonly-note"><AppIcon name="eye" /> Solo lectura</div>}
    </aside>

    <section className="content-shell">
      <header className="topbar">
        <div className="mobile-brand"><span className="brand-mark brand-logo"><Image src="/images/brand/logo-168.webp" alt="" width={36} height={36} priority unoptimized /></span><strong className="shell-header__mobile-title">Casa Linda Poker</strong></div>
        <div className="topbar-actions">
          <span className={`role-pill ${canEdit ? "admin" : "viewer"}`}><AppIcon name={canEdit ? "lock" : "eye"} /> {canEdit ? auth.username : "Visitante"}</span>
          {canEdit && <button className="icon-button" onClick={openSettings} data-tip="Configuración" aria-label="Configuración"><AppIcon name="settings" /></button>}
          {canEdit && undoAction && <button className="icon-button" onClick={undoLast} data-tip="Deshacer última acción" aria-label="Deshacer última acción"><AppIcon name="undo" /></button>}
          {canEdit && <button className="primary compact topbar-new-game" onClick={openNewGame}><AppIcon name="add" /> Nueva partida</button>}
          <button className="ghost compact access-switch" onClick={canEdit ? logout : () => { setFormError(""); enter("entry"); }} aria-label={canEdit ? "Cerrar sesión" : "Cambiar acceso"} title={canEdit ? "Cerrar sesión" : "Cambiar acceso"}><AppIcon name="exit" /><span className="access-switch__label">{canEdit ? "Salir" : "Cambiar acceso"}</span></button>
        </div>
      </header>

      <div key={view} className={`page-content ${view === "live" ? "page-content--live" : ""}`}>
        {expired && <div className="data-notice" role="status"><span>Tu sesión de administrador venció. Estás en modo visitante.</span><button className="secondary" onClick={() => { setFormError(""); setModal("login"); }}>Volver a ingresar</button></div>}
        {(dataError || gameReadError) && <div className="data-notice" role="status"><span>No pudimos cargar todos los datos.</span><button className="secondary" onClick={async () => {
          try { if (canEdit) await persistGames(games); const restoreAccess = accessMode === "viewer" && readClubAccess() === "admin"; await loadData({ restoreAccess, publicOnly: accessMode === "viewer" && !restoreAccess }); }
          catch { showToast("Primero volvé a intentar guardar la mesa.", "warning"); }
        }}>Reintentar</button></div>}
        {(view === "live" || view === "cashout" || view === "summary") && activeGame.id !== "empty" && <div className="session-strip">
        {canEdit && <div className={`save-state save-state--mobile ${saveState}`} role="status"><span />{activeGame.mode === "temporary" ? "Solo en esta pestaña" : saveState === "pending" ? "Guardado pendiente" : saveState === "saving" ? "Guardando cambios…" : "Guardado automático"}{saveState === "pending" && <button className="secondary" onClick={() => persistGames(games).catch(() => showToast("Todavía no se pudo guardar.", "error"))}>Reintentar guardado</button>}</div>}
        <div className="game-mode-note"><strong>{modeLabels[gameMode(activeGame.mode)]}</strong>{activeGame.mode === "temporary" && <><span>Solo en esta pestaña. No se guarda al recargar o cerrar.</span><button className="secondary" onClick={async () => { if (await ask("¿Descartar esta partida temporal y sus jugadores?", "Descartar partida", true)) { setGames((current) => current.filter((game) => game.id !== activeGame.id)); go({ view: "home" }); } }}>Descartar</button></>}</div>
        </div>}
        {(view === "live" || view === "cashout" || view === "summary") && activeMode !== "chips" && activeGame.inputCurrency === "USD" && <p className="game-mode-note">Buy-in original: {activeGame.inputBuyIn?.toLocaleString("es-PY")} USD = {money(activeGame.standardBuyIn)} · cambio fijo: 1 USD = {money(activeGame.exchangeRate ?? 6000)}. Operaciones en Gs.</p>}
        {(view === "calculator" || view === "sidepots") && <div className="desk-switch" role="group" aria-label="Calculadoras">
          <button aria-pressed={view === "calculator"} onClick={() => navigate("calculator")}><AppIcon name="chips" /> Fichas</button>
          <button aria-pressed={view === "sidepots"} onClick={() => navigate("sidepots")}><AppIcon name="pots" /> Side Pots</button>
        </div>}
        {view === "sidepots" && <SidePotCalculator mesaMode={gameMode(liveGame?.mode)} mesaPlayers={liveGame?.players.map(p=>({id:p.id,name:p.name})) ?? []} />}
        {view === "calculator" && <ChipCalculator canEdit={canEdit} />}
        {view === "home" && <section className="home-page">
          <header className="desk-heading"><h1>Panel de mesa</h1>{canEdit && <button className="primary home-new-game" onClick={openNewGame}><AppIcon name="add" /> Nueva partida</button>}</header>
          <div className="home-workbench">
            <section className={liveGame ? "live-pass" : "live-pass last-result"} aria-label={liveGame ? "Mesa en vivo" : "Último resultado"}>
              {liveGame ? <>
                <span className="pass-state"><i aria-hidden="true" /> En vivo</span>
                <h2 className="pass-name">{liveGame.name}</h2>
                <p className="pass-facts">{modeLabels[gameMode(liveGame.mode)]} · {liveGame.players.length} jugadores</p>
                <p className="pass-facts">Última actualización · {time(updateDate(updatedAt[liveGame.id]) || liveGame.startedAt)}</p>
                <span className="club-deck" aria-hidden="true" />
                <button className="primary" onClick={() => selectGame(liveGame)}>Ver mesa en vivo</button>
              </> : <>
                <span className="pass-state"><AppIcon name="trophy" /> Último resultado</span>
                <h2 className="pass-name">{latestResult?.name ?? (!loaded ? "Cargando partidas…" : gameReadError ? "Resultados no disponibles" : "Todavía no hay sesiones")}</h2>
                {latestResult ? <>
                  <p className="pass-facts">{finishedAt(latestResult) ? resultDateFormat.format(finishedAt(latestResult)) : "Fecha no disponible"} · {modeLabels[gameMode(latestResult.mode)]}</p>
                  <button className="primary" onClick={() => selectGame(latestResult)}>Ver resumen</button>
                </> : loaded && !gameReadError && <p className="pass-facts">La primera sesión finalizada aparecerá acá.</p>}
              </>}
            </section>
            <section className="home-tools" aria-labelledby="home-tools-title">
              <div className="home-tools__heading"><h2 id="home-tools-title">Calculadoras</h2></div>
              <div className="home-links home-tools__links">
                <button onClick={() => navigate("calculator")}><ToolArtwork /><span><strong>Fichas</strong><small>Repartos e inventario</small></span></button>
                <button onClick={() => navigate("sidepots")}><ToolArtwork pots /><span><strong>Side Pots</strong><small>Pozos de all-in</small></span></button>
              </div>
            </section>
          </div>
          <section className="desk-session"><h2>Resumen de sesiones</h2>
            <div className="dashboard-stats" aria-label="Resumen de Casa Linda">
              <article className="dashboard-stat"><span><AppIcon name="history" /> Sesiones cerradas</span><strong>{gamesLoaded ? savedSessions.length : "—"}</strong><small>Fichas y CASHGAME</small></article>
              {liveGame && <article className="dashboard-stat"><span><AppIcon name="live" /> Buy-in actual</span><strong>{formatAmount(liveGame.standardBuyIn, liveGame.mode)}</strong><small>Ciegas {formatBlinds(liveGame.blinds, liveGame.mode)}</small></article>}
            </div>
          </section>
          {canEdit && <AdminNotes />}
          {canEdit && temporaryGames.length > 0 && <section className="temporary-sessions">
            <div><span className="section-kicker">SOLO EN ESTA PESTAÑA</span><h2>Mesas temporales</h2></div>
            <div className="home-links">
              {temporaryGames.map((game) => <button key={game.id} onClick={() => selectGame(game)}><span className="home-link-icon"><AppIcon name="live" /></span><span><strong>{game.name}</strong><small>{game.status === "active" ? "Continuar en vivo" : "Volver al resumen"}</small></span><b aria-hidden="true">→</b></button>)}
            </div>
          </section>}
        </section>}

        {(view === "invalid" || ((view === "summary" || view === "live" || view === "cashout") && activeGame.id === "empty")) &&
          <section className="empty-state">
            <span className="empty-state__icon"><AppIcon name={view === "live" ? "live" : "history"} /></span>
            <h1>{view === "invalid" ? "Enlace inválido" : gameReadError ? "No pudimos cargar la partida" : !gamesLoaded ? "Cargando partidas…" :
              selectedGame ? (selectedGame.status === "active" ? "La partida sigue en vivo" : "La partida ya finalizó") :
              route.id ? "Partida no disponible" : "No hay una mesa activa"}</h1>
            {route.id && gamesLoaded && !gameReadError && !selectedGame && <p>La partida puede haberse eliminado o haber sido temporal.</p>}
            {selectedGame && <button className="primary" onClick={() => selectGame(selectedGame)}>{selectedGame.status === "active" ? "Ver mesa en vivo" : "Ver resumen"}</button>}
            {!selectedGame && (gamesLoaded || view === "invalid") && <button className="secondary" onClick={() => navigate("history")}>Ver historial</button>}
            {!route.id && (view === "live" || view === "cashout") && canEdit && gamesLoaded && <button className="primary" onClick={openNewGame}>Nueva partida</button>}
          </section>}

        {view === "live" && activeGame.id !== "empty" && <>
          <div className="live-console">
            <section className="session-hero">
              <div className="session-title-block">
                <span className="pass-state"><i /> Mesa en vivo</span>
                <h1>{activeGame.name}</h1>
                <p className="session-description">{formatBlinds(activeGame.blinds, activeMode)}{activeGame.notes ? ` · ${activeGame.notes}` : ""}</p>
              </div>
              <span className="club-deck" aria-hidden="true" />
            </section>
            <section className="metric-grid" aria-label="Estado de la mesa">
              <article className="metric featured"><span>{activeMode === "chips" ? "Fichas en la mesa" : "Dinero en la mesa"}</span><strong>{activeGame.legacy ? "Histórico" : <MotionNumber value={totals.entered} format={money} />}</strong><small>{activeGame.legacy ? "Resultado neto importado" : `${totals.buyIns} buy-ins · ${totals.rebuys} recompras`}</small></article>
              <article className="metric"><span>Jugadores</span><strong>{totals.players}</strong></article>
              <article className="metric"><span>Buy-in estándar</span><strong>{money(activeGame.standardBuyIn)}</strong></article>
              <article className="metric duration-metric"><span>Duración</span><strong><ElapsedTime start={activeGame.startedAt} end={activeGame.endedAt}/></strong><small>Desde las {time(activeGame.startedAt)}</small></article>
            </section>
            {canEdit && <div className="heading-actions"><button className="secondary" onClick={() => navigate("cashout")}>Cierre de caja</button><button className="primary" onClick={openAddPlayer}><AppIcon name="add" /> Agregar jugador</button></div>}
          </div>
          {!canEdit && <div className="viewer-banner"><AppIcon name="eye" /><span><strong>Vista pública</strong> Últimos movimientos guardados · Solo lectura</span></div>}
          <nav className="live-shortcuts" aria-label="Secciones de la mesa">
            {[["mesa-jugadores","players","Jugadores"],["mesa-tapete","live","Tapete"],["mesa-actividad","history","Actividad"]].map(([id,icon,label]) =>
              <button key={id} onClick={() => { const section = document.getElementById(id); section?.focus({preventScroll:true}); section?.scrollIntoView({block:"start"}); }}><AppIcon name={icon} />{label}</button>)}
          </nav>
          <div className="live-content"><section className="club-overview" id="mesa-tapete" tabIndex={-1} aria-label="Tapete">
            <MiniPokerTable game={activeGame} avatarUrlForPlayer={avatarUrlForPlayer} />
            <aside className="activity-panel" id="mesa-actividad" tabIndex={-1} aria-label="Actividad reciente"><div className="panel-title"><div><span className="section-kicker">MOVIMIENTOS</span><h3>Actividad reciente</h3></div><span className="pulse" /></div><div className="activity-list" aria-live="polite">{recentMovements.length ? recentMovements.map((movement) => <div className={`activity-item ${movement.type}`} key={movement.id}><span className="activity-icon">{movement.type === "rebuy" ? "↻" : "+"}</span><div><strong>{movement.playerName}</strong><span>{movement.type === "rebuy" ? "realizó una recompra" : "ingresó a la partida"} · {time(movement.createdAt)}</span></div><b>{formatCompactAmount(movement.amount, activeMode)}</b></div>) : <p className="empty-note">Sin movimientos detallados.</p>}</div><div className="table-note"><span>Buy-in de la casa</span><strong>{money(activeGame.standardBuyIn)}</strong></div></aside>
          </section>
          <section className="players-area" id="mesa-jugadores" tabIndex={-1} aria-label="Jugadores"><div className="section-toolbar"><div><span className="section-kicker">ASIENTOS</span><h2>Jugadores</h2><span>{search ? `${sortedPlayers.length} de ${totals.players}` : `${totals.players} en la mesa`}</span></div><div className="filters"><label className="search-box"><AppIcon name="search" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar jugador" aria-label="Buscar jugador" /></label><select value={sortBy} onChange={(event) => setSortBy(event.target.value)} aria-label="Ordenar jugadores"><option value="inversion">Mayor inversión</option><option value="menor">Menor inversión</option><option value="recompras">Más recompras</option><option value="nombre">Nombre</option></select></div></div>
            {!sortedPlayers.length && <p className="empty-note">{search ? "Ningún jugador coincide con la búsqueda." : "Todavía no hay jugadores en esta mesa."}</p>}
            <MotionList className="player-grid" order={JSON.stringify(sortedPlayers.map(p => p.id))}>{sortedPlayers.map((player) => { const buyIns = player.movements.filter((movement) => movement.type === "buyin").length; const rebuys = player.movements.filter((movement) => movement.type === "rebuy").length; const latest = [...player.movements].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]; return <article className="player-card" key={player.id} data-motion-id={player.id}><div className="player-top"><ProfileAvatar name={player.nickname || player.name} url={avatarUrlForPlayer(player)} large /><div className="player-identity"><strong key={player.nickname || player.name}>{player.nickname || player.name}</strong><span>{player.nickname ? player.name : activeGame.legacy ? "Histórico" : "Jugador"}</span></div>{player.movements.length > 0 && <button className="card-menu" onClick={event => menuPlayerId === player.id ? dismissPanel(event.currentTarget.closest("article")?.querySelector(".movement-list") ?? null, () => setMenuPlayerId(current => current === player.id ? null : current)) : setMenuPlayerId(player.id)} aria-expanded={menuPlayerId === player.id} aria-label={`Ver movimientos de ${player.name}`}><AppIcon name="menu" /></button>}</div><div className="player-total"><span>{activeGame.legacy ? "Resultado" : "Inversión"}</span><strong className={activeGame.legacy ? result(player) > 0 ? "positive" : result(player) < 0 ? "negative" : "neutral" : ""}>{activeGame.legacy ? `${result(player) > 0 ? "+" : ""}${money(result(player))}` : <MotionNumber value={invested(player)} format={money} />}</strong></div>{canEdit && !activeGame.legacy && <button className="secondary participant-edit" onClick={()=>{setEditPlayerId(player.id);setModal("edit-player");}}><AppIcon name="edit" /> Editar jugador</button>}<div className="player-meta"><span><b>{buyIns}</b> buy-in{buyIns !== 1 ? "s" : ""}</span><span><b>{rebuys}</b> recompra{rebuys !== 1 ? "s" : ""}</span><span>Último {latest ? time(latest.createdAt) : "—"}</span></div>{canEdit && !activeGame.legacy && <><div className="player-actions"><button className="buyin-button" onClick={() => addMovement(player.id, "buyin")}><AppIcon name="add" /> Buy-in</button><button className="rebuy-button" onClick={() => addMovement(player.id, "rebuy")}><AppIcon name="add" /> Recompra</button></div><button className="custom-link" onClick={() => openAmount(player.id, "rebuy")}>½ buy-in o monto personalizado</button></>}{menuPlayerId === player.id && <div className="movement-list"><div className="movement-list-title"><strong>Movimientos</strong><button onClick={event => dismissPanel(event.currentTarget.closest(".movement-list"), () => setMenuPlayerId(current => current === player.id ? null : current))} aria-label="Cerrar movimientos"><AppIcon name="close" /></button></div>{[...player.movements].reverse().map((movement) => <button key={movement.id} disabled={!canEdit} onClick={() => editMovement(player.id, movement)}><span><i className={movement.type} />{movement.type === "rebuy" ? "Recompra" : "Buy-in"}<small>{time(movement.createdAt)}</small></span><strong>{money(movement.amount)} {canEdit && <em>Editar</em>}</strong></button>)}</div>}</article>; })}{canEdit && !activeGame.legacy && <button className="add-player-card" onClick={openAddPlayer}><span><AppIcon name="add" /></span><strong>Agregar jugador</strong><small>{activeGame.mode === "temporary" ? "Crear un jugador temporal" : "Elegir registrado o crear uno"}</small></button>}</MotionList>
          </section></div>
        </>}

        {view === "cashout" && canEdit && activeGame.id !== "empty" && <section className="cashout-page">
          <div className="page-heading"><div><div className="eyebrow">Cierre de caja</div><h1>¿Con cuánto terminó cada uno?</h1><p>Ingresá el {activeMode === "chips" ? "total final de fichas" : "importe final en guaraníes"} de cada jugador. Si alguien terminó sin fichas, ingresá 0.</p></div><button className="secondary" onClick={() => navigate("live")}>Volver a la mesa</button></div>
          <div className={`balance-banner ${!totals.players || pendingCashOuts ? "pending" : totals.cashOuts === totals.entered ? "balanced" : totals.cashOuts < totals.entered ? "missing" : "extra"}`}>
            <div className="balance-icon" aria-hidden="true">{!totals.players || pendingCashOuts ? "◷" : totals.cashOuts === totals.entered ? "✓" : "!"}</div>
            <div><span>{!totals.players || pendingCashOuts ? "Caja por completar" : totals.cashOuts === totals.entered ? "Caja cuadrada" : totals.cashOuts < totals.entered ? "Faltante en caja" : "Sobrante en caja"}</span><strong>{!totals.players ? "Sin jugadores" : pendingCashOuts ? `Falta ${pendingCashOuts} de ${totals.players}` : totals.cashOuts === totals.entered ? "Todo coincide" : money(Math.abs(totals.entered - totals.cashOuts))}</strong></div>
            <div className="balance-totals"><span>Ingresado <b>{money(totals.entered)}</b></span><span>Cash-outs <b><MotionNumber value={totals.cashOuts} format={money} /></b></span></div>
          </div>
          {totals.players > 0 && <div className="cashout-table"><div className="cashout-head"><span>Jugador</span><span>Invertido</span><span>Cash-out final</span><span>Resultado</span><span>ROI</span></div>
            {activeGame.players.map((player) => {
              const investment = invested(player);
              const profit = result(player);
              const roi = investment ? (profit / investment) * 100 : 0;
              const valueStyle = player.cashOut === null ? "neutral" : profit > 0 ? "positive" : profit < 0 ? "negative" : "neutral";
              return <div className="cashout-row" key={player.id}>
                <div className="cashout-player"><ProfileAvatar name={player.nickname || player.name} url={avatarUrlForPlayer(player)} /><div><strong>{player.nickname || player.name}</strong><small>{player.movements.filter((m) => m.type === "buyin").length} buy-in · {player.movements.filter((m) => m.type === "rebuy").length} recompras</small></div></div>
                <strong><small className="cashout-cell-label">Invertido</small>{money(investment)}</strong>
                <label className="money-input"><span>{amountUnit(activeMode)}</span><input aria-label={`Cash-out final de ${player.nickname || player.name}`} type="number" inputMode="numeric" min="0" step="1" placeholder="Cash-out" disabled={finalizing} value={player.cashOut ?? ""} onChange={(event) => setCashOut(player.id, event.target.value === "" ? null : Number(event.target.value))} /></label>
                <strong className={valueStyle}><small className="cashout-cell-label">Resultado</small>{player.cashOut === null ? "—" : `${profit > 0 ? "+" : ""}${money(profit)}`}</strong>
                <span className={valueStyle}><small className="cashout-cell-label">ROI</small>{player.cashOut === null ? "—" : `${roi > 0 ? "+" : ""}${roi.toFixed(1)}%`}</span>
              </div>;
            })}
          </div>}
          <div className="cashout-footer"><div><strong>{!totals.players ? "Agregá jugadores para cerrar la caja" : pendingCashOuts ? "Completá los cash-outs pendientes" : "Verificá los valores antes de cerrar"}</strong><span>Podrás reabrir la partida si necesitás corregir algo.</span></div><button className="primary large" onClick={requestFinalize} disabled={finalizing || !totals.players || pendingCashOuts > 0}>{finalizing ? "Guardando cierre…" : "Finalizar partida"}</button></div>
        </section>}

        {view === "history" && <div className="archive-tabs" role="group" aria-label="Base de resultados"><button className={archiveMode === "chips" ? "selected" : ""} aria-pressed={archiveMode === "chips"} onClick={() => updateArchive({ mode: "chips" })}>Fichas</button><button className={archiveMode === "cash" ? "selected" : ""} aria-pressed={archiveMode === "cash"} onClick={() => updateArchive({ mode: "cash" })}>CASHGAME · real</button>{archiveMode === "cash" && canEdit && <a href="/api/cash-export" download>Exportar plantilla CSV</a>}</div>}

        {view === "history" && <section className="history-page"><div className="page-heading"><div><div className="eyebrow">Archivo de Casa Linda</div><h1>{archiveMode === "cash" ? "Historial CASHGAME" : "Historial de partidas"}</h1><p>{archiveMode === "cash" ? "Dinero real · registro independiente de las partidas a fichas." : "Partidas a fichas · historial habitual."}</p></div>{canEdit && <button className="primary" onClick={openNewGame}><AppIcon name="add" /> Nueva partida</button>}</div><div className="history-filter"><label className="search-box"><AppIcon name="search" /><input type="search" value={historySearch} onChange={(event) => updateArchive({ search: event.target.value })} placeholder="Buscar partida" aria-label="Buscar partida en el historial" /></label><span>{archivedGames.length} {archivedGames.length === 1 ? "partida" : "partidas"}</span></div><MotionList className="history-list" order={JSON.stringify(archivedGames.map(g=>g.id))}>{!archivedGames.length && <p className="game-mode-note">{!loaded ? "Cargando historial…" : dataError ? "No se pudo cargar el historial completo." : historySearch ? "No se encontraron partidas con ese nombre." : "Todavía no hay partidas en este registro."}</p>}{archivedGames.map((game) => { const total = game.players.reduce((sum, player) => sum + invested(player), 0); return <article key={game.id} className="history-card" data-motion-id={game.id} onClick={event => selectGame(game, game.status === "finalized" ? event.currentTarget : undefined)}><span className={`status-pill ${game.status}`}><i />{game.status === "active" ? "Activa" : "Finalizada"}</span><div className="history-main"><time className="ledger-date" dateTime={game.startedAt}><b>{dateParts(game.startedAt).day}</b><span>{dateParts(game.startedAt).month}</span></time><div className="history-main-copy"><strong>{game.name}</strong><span>{dateTime(game.startedAt)} · {modeLabels[gameMode(game.mode)]} · {game.legacy ? "Importada de Sheets" : formatBlinds(game.blinds, game.mode)}</span><div className="history-avatars" aria-label={`Jugadores de ${game.name}`}>{game.players.slice(0, 5).map((player) => <ProfileButton key={player.id} player={player} onOpen={(p) => openPlayerProfile(game, p)} className="history-profile-button"><ProfileAvatar name={player.nickname || player.name} url={avatarUrlForPlayer(player)} /></ProfileButton>)}{game.players.length > 5 && <span className="history-avatar-more">+{game.players.length - 5}</span>}</div></div></div><div className="history-stat"><span>Jugadores</span><strong>{game.players.length}</strong></div><div className="history-stat"><span>Total jugado</span><strong>{game.legacy ? "—" : formatAmount(total, game.mode)}</strong></div><div className="history-stat"><span>Duración</span><strong>{game.legacy ? "Histórica" : <ElapsedTime start={game.startedAt} end={game.endedAt}/>}</strong></div><div className="history-actions"><button className="history-open" onClick={(event) => { event.stopPropagation(); selectGame(game, game.status === "finalized" ? event.currentTarget.closest("article") ?? undefined : undefined); }}>{game.status === "active" ? "Ver en vivo" : "Ver resumen"} →</button>{canEdit && <button className="history-delete" onClick={(event) => { event.stopPropagation(); setDeleteTarget(game); setFormError(""); setModal("delete-game"); }} aria-label={`Eliminar ${game.name}`}><AppIcon name="trash" /> Eliminar</button>}</div></article>; })}</MotionList></section>}
        {fromProfile && (view === "summary" || view === "live") && <button className="secondary profile-back" onClick={() => window.history.back()}>← Volver al perfil del jugador</button>}
        {view === "stats" && <PlayerStatistics games={publicGames} roster={roster} canEdit={canEdit} selectedKey={route.id ?? null} onSelect={id => transitionScreen(() => go({ view: "stats", id: id ?? undefined }))} filter={statsFilter} onFilter={setStatsFilter} dataReady={gamesLoaded && loaded} dataError={dataError || gameReadError} onShare={profile => shareLink(profile.name, clubHref({ view: "stats", id: profileLinkKey(profile) }))} onUpload={(id, photo) => { const player = roster.find(entry => entry.id === id); if (player) uploadAvatar(player, photo); }} onOpen={(id) => { const game = games.find(entry => entry.id === id); if (game) selectGame(game); }} />}
        {view === "summary" && activeGame.id !== "empty" && <SummaryView
          game={activeGame} canEdit={canEdit && !activeGame.legacy} onChangeMode={canEdit ? openChangeMode : undefined}
          avatarUrlForPlayer={avatarUrlForPlayer} onCopy={copy} notify={showToast}
          onShareLink={activeMode === "temporary" ? undefined : () => shareLink(activeGame.name, clubHref({ view: "summary", id: activeGame.id }))}
          onTransfers={canEdit && activeMode !== "temporary" ? async () => { try { await persistGames(games); setModal("transfers"); } catch { showToast("Guardá la partida antes de gestionar pagos.", "warning"); } } : undefined}
          onReopen={reopenGame} onOpenProfile={activeMode === "temporary" ? undefined : player => openPlayerProfile(activeGame, player)}
        />}
      </div>
    </section>

    <nav className="mobile-nav" style={{"--nav-index": navItems.findIndex(item => item.id === navSection), "--nav-count":navItems.length} as React.CSSProperties} aria-label="Navegación móvil">{navItems.map((item) => <button key={item.id} className={navSection === item.id ? "active" : ""} aria-current={view === item.id ? "page" : navSection === item.id ? "location" : undefined} onClick={() => navigate(item.id)}><AppIcon name={item.icon} /><span>{item.label === "Estadísticas" ? "Ranking" : item.label}</span></button>)}</nav>
    {toast && <div className="toast" key={toast.id} data-tone={toast.tone} role="status"><span aria-hidden="true">{toast.tone === "success" ? "✓" : toast.tone === "info" ? "♠" : "!"}</span><p>{toast.message}</p>{canEdit && undoAction && /^(Recompra|Buy-in) de /.test(toast.message) && <button onClick={undoLast}>Deshacer</button>}</div>}

    {copyFallback !== null && <div className="modal-backdrop"><Modal title="Copiar para compartir" subtitle="Seleccioná y copiá el contenido" close={() => setCopyFallback(null)}>
      <label className="copy-fallback"><textarea aria-label="Contenido para copiar" readOnly value={copyFallback} autoFocus onFocus={event => event.currentTarget.select()} /></label>
    </Modal></div>}
    {modal && <div className="modal-backdrop" data-dialog={modal} onMouseDown={(event) => !connectingSheets && !changingMode && !addingPlayer && !deletingGame && event.target === event.currentTarget && setModal(null)}>
      {modal === "login" && <AuthModal setup={false} error={formError} close={() => setModal(null)} submit={submitLogin} />}
      {modal === "edit-player" && editPlayerId && activeGame.players.some(p=>p.id===editPlayerId) && <Modal title="Corregir jugador" subtitle="Solo afecta a la participación en esta mesa" close={()=>{if(!editingPlayer)setModal(null);}}><ParticipantEditor player={activeGame.players.find(p=>p.id===editPlayerId)!} roster={roster.filter(r=>!activeGame.players.some(p=>rosterMatchesPlayer(r,p)))} temporary={activeGame.mode==="temporary"} onSave={correctPlayer}/></Modal>}
      {modal === "transfers" && canEdit && <Modal title="Transferencias" subtitle={activeGame.name} close={()=>setModal(null)}><Transfers gameId={activeGame.id} mode={activeMode}/></Modal>}
      {modal === "change-mode" && <Modal title="Cambiar tipo de partida" subtitle={activeGame.name} close={() => { if (!changingMode) setModal(null); }}><form className="form-grid" onSubmit={(event) => { event.preventDefault(); changeGameMode(); }}><fieldset className="mode-picker full" disabled={changingMode}><legend>Guardar esta sesión como</legend>{(["chips", "cash", "temporary"] as GameMode[]).map((mode) => <label className={targetGameMode === mode ? "selected" : ""} key={mode}><input type="radio" name="targetMode" checked={targetGameMode === mode} onChange={() => setTargetGameMode(mode)} /><span><strong>{modeLabels[mode]}</strong><small>{mode === "chips" ? "Historial y estadísticas habituales de fichas." : mode === "cash" ? "Registro y estadísticas exclusivos de dinero real." : "Se quita del historial. Solo permanece en esta pestaña hasta recargarla o cerrarla."}</small></span></label>)}</fieldset>{targetGameMode === "temporary" && <div className="warning-box full"><span>!</span><div><strong>Dejará de guardarse</strong><p>Se retirará de ambos historiales y sus estadísticas. Podés volver a guardarla desde este resumen antes de cerrar o recargar. Los perfiles permanentes ya registrados se conservan.</p></div></div>}{activeGame.legacy && <p className="mode-help full">Sesión importada: se reclasifica en esta app. El registro original de Google Sheets se conserva.</p>}{formError && <p className="form-error full" role="alert">{formError}</p>}<button className="primary large full" type="submit" disabled={changingMode || targetGameMode === (gameMode(activeGame.mode))}>{changingMode ? "Actualizando…" : targetGameMode === "temporary" ? "Convertir y quitar del historial" : "Guardar tipo de partida"}</button></form></Modal>}
      {modal === "new-game" && <Modal title="Nueva partida" subtitle="Configurá la mesa en menos de un minuto" close={() => setModal(null)}><form className="form-grid" onSubmit={(event) => { event.preventDefault(); createGame(event.currentTarget); }}><fieldset className="mode-picker full"><legend>Tipo de partida</legend>{(["chips", "cash", "temporary"] as GameMode[]).map((mode) => <label key={mode} className={newGameMode === mode ? "selected" : ""}><input type="radio" name="mode" value={mode} checked={newGameMode === mode} onChange={() => { setNewGameMode(mode); if (mode === "chips") { if (newGameCurrency === "USD") setNewGameBuyIn(""); setNewGameCurrency("PYG"); } }} /><span><strong>{modeLabels[mode]}</strong><small>{mode === "chips" ? "Historial habitual y Google Sheets de fichas." : mode === "cash" ? "Base exclusiva CASHGAME y estadísticas separadas. No se mezcla con fichas." : "Calculadora para otra mesa. Todos los jugadores son nuevos; nada se guarda. Se pierde al recargar o cerrar la pestaña."}</small></span></label>)}</fieldset><label className="full">Nombre de la partida<input name="name" value={newGameName ?? defaultGameName} onChange={event => setNewGameName(event.target.value)} /></label><StakeFields mode={newGameMode} amount={newGameBuyIn} currency={newGameCurrency} buyInBB={newGameBuyInBB} onAmount={(value) => { setNewGameBuyIn(value); setFormError(""); }} onCurrency={(currency) => { setNewGameCurrency(currency); setNewGameBuyIn(""); setFormError(""); }} onBuyInBB={setNewGameBuyInBB} /><label className="full">Notas<textarea name="notes" placeholder="Formato, reglas o detalles de la noche" /></label>{formError && <p className="full stake-error" role="alert">{formError}</p>}<button className="primary large full" type="submit" disabled={!newGameStakes}>Crear y abrir la mesa</button></form></Modal>}
      {modal === "add-player" && <Modal title="Agregar jugador" subtitle={activeGame.mode === "temporary" ? "Jugadores nuevos · no se guardan" : "Los más frecuentes aparecen primero"} close={() => { if (!addingPlayer) setModal(null); }}><form className="form-grid" onSubmit={(event) => { event.preventDefault(); addPlayer(event.currentTarget); }}>{activeGame.mode !== "temporary" && <><label className="full">Buscar jugador<div className="search-box roster-search-box"><AppIcon name="search" /><input autoFocus value={rosterSearch} onChange={(event) => { const query = event.target.value; setRosterSearch(query); const firstMatch = availableRoster.find((entry) => normalizedName(`${entry.name} ${entry.nickname ?? ""}`).includes(normalizedName(query))); setPlayerChoice(firstMatch?.id ?? "__new"); setFormError(""); }} placeholder="Escribí un nombre o apodo" /></div></label><label className="full">Jugador<select value={playerChoice} onChange={(event) => { setPlayerChoice(event.target.value); setFormError(""); }}>{filteredAvailableRoster.length ? filteredAvailableRoster.map((entry) => { const sessions = rosterSessionCounts.get(entry.id) ?? 0; return <option key={entry.id} value={entry.id}>{entry.nickname ? `${entry.nickname} · ${entry.name}` : entry.name} · {sessions} {sessions === 1 ? "sesión" : "sesiones"}</option>; }) : <option value="__empty" disabled>Sin coincidencias registradas</option>}<option value="__new">＋ Añadir una persona nueva</option></select></label></>}{playerChoice === "__new" && <><label>Nombre<input name="name" placeholder="Nombre del jugador" /></label><label>Apodo <small>opcional</small><input name="nickname" placeholder="Cómo aparece" /></label>{activeGame.mode !== "temporary" && <label className="full">Guardar como<select value={playerKind} onChange={(event) => setPlayerKind(event.target.value as "temporal" | "permanente")}><option value="temporal">Temporal · solo esta partida</option><option value="permanente">Permanente · queda registrado</option></select></label>}</>}<label className="full">Buy-in inicial ({amountUnit(activeMode)})<input name="buyin" type="number" inputMode="numeric" min="1" step="1" required defaultValue={activeGame.standardBuyIn} /></label>{formError && <p className="form-error full" role="alert">{formError}</p>}<button className="primary large full" type="submit" disabled={addingPlayer}>{addingPlayer ? "Agregando…" : "Agregar con buy-in"}</button></form></Modal>}
      {modal === "amount" && amountTarget && <Modal title={amountTarget.type === "rebuy" ? "Registrar recompra" : "Registrar buy-in"} subtitle={activeGame.name} close={() => setModal(null)}>
        {activeGame.players.filter(player => player.id === amountTarget.playerId).map(player =>
          <div className="movement-ticket" key={player.id}><ProfileAvatar name={player.nickname || player.name} url={avatarUrlForPlayer(player)} /><div><small>Jugador</small><strong>{player.nickname || player.name}</strong></div><div><small>Inversión actual</small><strong>{money(invested(player))}</strong></div></div>)}
        <div className="quick-amounts"><button type="button" aria-pressed={customAmount === activeGame.standardBuyIn} onClick={() => setCustomAmount(activeGame.standardBuyIn)} className={customAmount === activeGame.standardBuyIn ? "selected" : ""}>+1 buy-in<strong>{money(activeGame.standardBuyIn)}</strong></button><button type="button" aria-pressed={customAmount === Math.max(1, Math.round(activeGame.standardBuyIn / 2))} onClick={() => setCustomAmount(Math.max(1, Math.round(activeGame.standardBuyIn / 2)))} className={customAmount === Math.max(1, Math.round(activeGame.standardBuyIn / 2)) ? "selected" : ""}>+½ buy-in<strong>{money(Math.max(1, Math.round(activeGame.standardBuyIn / 2)))}</strong></button></div><label className="custom-amount-label">Monto personalizado<div className="money-input large"><span>{amountUnit(activeMode)}</span><input type="number" inputMode="numeric" value={customAmount} onChange={(event) => setCustomAmount(Number(event.target.value))} /></div></label><button className="primary large full-width" disabled={!validAmount(customAmount)} onClick={() => { if (addMovement(amountTarget.playerId, amountTarget.type, customAmount)) setModal(null); }}>Confirmar {money(customAmount)}</button></Modal>}
      {modal === "edit-movement" && editingMovement && <Modal title="Corregir movimiento" subtitle={`${editingMovement.movement.type === "rebuy" ? "Recompra" : "Buy-in"} registrada a las ${time(editingMovement.movement.createdAt)}`} close={() => setModal(null)}><label className="custom-amount-label">Monto<div className="money-input large"><span>{amountUnit(activeMode)}</span><input type="number" inputMode="numeric" value={customAmount} onChange={(event) => setCustomAmount(Number(event.target.value))} /></div></label><div className="modal-actions"><button className="danger-text" onClick={deleteMovement}><AppIcon name="trash" /> Eliminar</button><button className="primary" disabled={!validAmount(customAmount)} onClick={saveEditedMovement}>Guardar corrección</button></div></Modal>}
      {modal === "close-warning" && <Modal title="La caja no cuadra" subtitle="Revisá los cash-outs antes de finalizar" close={() => setModal(null)}><div className="warning-box"><span>!</span><div><strong>{totals.cashOuts < totals.entered ? "Faltan" : "Sobran"} {money(Math.abs(totals.entered - totals.cashOuts))}</strong><p>Ingresaron {money(totals.entered)} y se registraron {money(totals.cashOuts)} en cash-outs.</p></div></div><div className="modal-actions"><button className="secondary" onClick={() => setModal(null)}>Volver y revisar</button><button className="danger" disabled={finalizing} onClick={finalizeGame}>{finalizing ? "Guardando cierre…" : "Finalizar con diferencia"}</button></div></Modal>}
      {modal === "delete-game" && deleteTarget && <Modal title="Eliminar historial" subtitle="Esta acción elimina la partida del historial" close={() => { if (!deletingGame) setModal(null); }}><div className="warning-box"><span>!</span><div><strong>¿Eliminar {deleteTarget.name}?</strong><p>Se eliminarán sus jugadores, movimientos, cash-outs y resultados. Esta acción no se puede deshacer.</p></div></div><div className="modal-actions"><button className="secondary" disabled={deletingGame} onClick={() => setModal(null)}>Cancelar</button><button className="danger" disabled={deletingGame} onClick={deleteGame}>{deletingGame ? "Eliminando…" : "Sí, eliminar historial"}</button></div>{formError && <p className="form-error" role="alert">{formError}</p>}</Modal>}
      {modal === "settings" && <Modal title="Google Sheets" subtitle="Configuración de la conexión" close={() => { if (!connectingSheets) setModal(null); }}>
        <SheetSettings save={saveSettings} busy={connectingSheets} error={formError} />
      </Modal>}
    </div>}
  </main>;
}

function AuthModal({ setup, error, close, submit }: { setup: boolean; error: string; close: () => void; submit: (form: HTMLFormElement, setup: boolean) => void }) {
  return <Modal title={setup ? "Crear acceso administrador" : "Acceso administrador"} subtitle={setup ? "Elegí tus credenciales privadas. No se mostrarán a nadie." : "Solo el administrador puede editar la mesa"} close={close}><form className="form-grid" onSubmit={(event) => { event.preventDefault(); submit(event.currentTarget, setup); }}><label className="full">Usuario<input name="username" autoComplete="username" autoFocus minLength={3} required /></label><label className="full">Contraseña<input name="password" type="password" autoComplete={setup ? "new-password" : "current-password"} minLength={10} required /></label>{setup && <p className="security-note full"><AppIcon name="lock" /> La contraseña se guarda cifrada y nunca se copia a Google Sheets.</p>}{error && <p className="form-error full">{error}</p>}<button className="primary large full" type="submit">{setup ? "Crear administrador" : "Entrar al panel"}</button></form></Modal>;
}

function SheetSettings({save, busy, error}: {save: (form: HTMLFormElement) => Promise<void>; busy: boolean; error: string}) {
  const [settings, setSettings] = useState<{connected: boolean; bridgeUrl: string} | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch("/api/settings", {signal: controller.signal});
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setSettings({connected: Boolean(data.connected), bridgeUrl: data.bridgeUrl ?? ""});
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void read();
    return () => controller.abort();
  }, [attempt]);
  if (!settings) return <div role="status" className={failed ? "data-notice" : "feature-loading motion-loading"}>{failed ? <>No se pudo cargar la configuración. <button className="secondary" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Reintentar</button></> : "Cargando configuración…"}</div>;
  return <><div className={`connection-state ${settings.connected ? "connected" : ""}`}><span>{settings.connected ? "✓" : "1"}</span><div><strong>{settings.connected ? "Google Sheets conectado" : "Activar el puente seguro"}</strong><p>Usa exclusivamente CasaLindaPoker-Leaderboard y mantiene intactas las pestañas actuales.</p></div></div><details className="bridge-guide" open={!settings.connected}><summary>Preparar Google Sheets</summary><ol className="setup-steps"><li><a href="/casa-linda-poker-apps-script.txt" target="_blank">Abrir el código preparado</a> y copiarlo.</li><li>En tu hoja: Extensiones → Apps Script. Pegalo y elegí “Implementar como aplicación web”.</li><li>Usá la misma clave privada en el código y debajo.</li></ol></details><form className="form-grid" onSubmit={(event) => { event.preventDefault(); save(event.currentTarget); }}><label className="full">URL de implementación /exec<input name="bridgeUrl" defaultValue={settings.bridgeUrl} placeholder="https://script.google.com/macros/s/…/exec" required /></label><label className="full">Clave privada del puente<input name="bridgeSecret" type="password" autoComplete="new-password" placeholder={settings.connected ? "Ingresá la clave para reconectar" : "Mínimo 12 caracteres"} required /></label>{error && <p role="alert" className="form-error full">{error}</p>}<button className="primary large full" type="submit" disabled={busy} aria-busy={busy}>{busy ? "Comprobando conexión…" : "Probar, importar y conectar"}</button></form></>;
}

function Modal({ title, subtitle, close, children }: { title: string; subtitle: string; close: () => void; children: React.ReactNode }) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!dialog?.contains(previousFocus)) dialog?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);
  // Disabling a pending submit can move focus to the document body.
  useEffect(() => {
    function recoverKeyboard(event: KeyboardEvent) {
      const panel = dialogRef.current;
      if (!panel || panel.contains(event.target as Node) || document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        dismissPanel(panel, close);
      } else if (event.key === "Tab") {
        event.preventDefault();
        panel.focus({preventScroll: true});
      }
    }
    document.addEventListener("keydown", recoverKeyboard);
    return () => document.removeEventListener("keydown", recoverKeyboard);
  }, [close]);
  const dismiss = () => dismissPanel(dialogRef.current, close);
  return <div ref={dialogRef} className="modal-card" role="dialog" aria-modal="true" aria-labelledby={id} aria-describedby={`${id}-description`} tabIndex={-1} onKeyDown={(event) => {
    if (event.key === "Escape") { event.preventDefault(); dismiss(); return; }
    if (event.key !== "Tab") return;
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]')].filter((element) => element.offsetWidth || element.offsetHeight);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first?.focus();
    }
  }}><div className="modal-header"><div><h2 id={id}>{title}</h2><p id={`${id}-description`}>{subtitle}</p></div><button type="button" onClick={dismiss} aria-label="Cerrar"><AppIcon name="close" /></button></div>{children}</div>;
}

function MiniPokerTable({ game, avatarUrlForPlayer }: { game: Game; avatarUrlForPlayer: (player: Player) => string | undefined }) {
  return <PokerTable players={game.players.map(player => {
    const name = player.nickname || player.name;
    const photo = avatarUrlForPlayer(player);
    return {
      id: player.id, name,
      amountLabel: buyInLabel(invested(player)),
      amountTitle: formatAmount(invested(player), game.mode),
      avatar: photo ? <ProfileAvatar name={name} url={photo} /> : null
    };
  })} />;
}

function SummaryView({ game, canEdit, onChangeMode, avatarUrlForPlayer, onCopy, notify, onShareLink, onTransfers, onReopen, onOpenProfile }: { game: Game; canEdit: boolean; onChangeMode?: () => void; avatarUrlForPlayer: (player: Player) => string | undefined; onCopy: (value: string, success: string) => Promise<void>; notify: (message: string, tone?: "success" | "warning" | "error" | "info") => void; onShareLink?: () => void; onTransfers?: () => void; onReopen: () => void; onOpenProfile?: (player: Player) => void }) {
  const money = (value: number) => formatAmount(value, game.mode);
  const ranking = [...game.players].sort((a, b) => result(b) - result(a)); const winner = ranking[0]; const loser = ranking[ranking.length - 1]; const mostRebuys = [...game.players].sort((a, b) => b.movements.filter((m) => m.type === "rebuy").length - a.movements.filter((m) => m.type === "rebuy").length)[0]; const total = game.players.reduce((sum, player) => sum + invested(player), 0); const maxAbs = Math.max(1, ...ranking.map((player) => Math.abs(result(player))));
  return <section className="summary-page" id="summary-card"><div className="summary-hero"><div><h1>Resultados de la noche</h1><p>{game.name} · {dateTime(game.startedAt)} · {game.legacy ? "Importada de Google Sheets" : <ElapsedTime start={game.startedAt} end={game.endedAt}/>}</p></div></div><SummaryActions
    key={game.id}
    data={{ name: game.name, date: dateTime(game.startedAt), gameMode: gameMode(game.mode),
      blinds: game.blinds, duration: game.legacy ? "Histórica" : duration(game.startedAt, game.endedAt), legacy: Boolean(game.legacy),
      players: ranking.map(player => ({ name: player.nickname || player.name, avatarUrl: avatarUrlForPlayer(player),
        invested: invested(player), cashOut: player.cashOut, net: result(player), rebuys: player.movements.filter(m => m.type === "rebuy").length })) }}
    text={[`${game.name} · Casa Linda Poker`, `${modeLabels[gameMode(game.mode)]} · ${dateTime(game.startedAt)}`,
      ...ranking.map((player, index) => `${index + 1}. ${player.nickname || player.name}: ${formatSignedAmount(result(player), game.mode)}`)].join("\n")}
    href={game.mode === "temporary" ? undefined : clubHref({ view: "summary", id: game.id })}
    onCopy={onCopy} notify={notify} onShareLink={onShareLink} onTransfers={onTransfers}
  />{onChangeMode && <div className="summary-type-control"><button className="secondary" onClick={onChangeMode}>Cambiar tipo de partida</button></div>}<div className="winner-card"><div className="winner-avatar-wrap">{winner ? <ProfileButton player={winner} onOpen={onOpenProfile} className="winner-profile-button"><ProfileAvatar name={winner.nickname || winner.name} url={avatarUrlForPlayer(winner)} large /></ProfileButton> : <div className="winner-crown">♛</div>}<span>♛</span></div><div><span>Ganador de la noche</span><h2>{winner ? <ProfileButton player={winner} onOpen={onOpenProfile}>{winner.nickname || winner.name}</ProfileButton> : "—"}</h2><p>{game.legacy ? "Resultado neto del historial" : winner ? `Con ${money(winner.cashOut ?? 0)} de cash-out` : "Sin resultados"}</p></div><strong>{winner ? `${result(winner) > 0 ? "+" : ""}${money(result(winner))}` : "—"}</strong></div><div className="summary-highlights"><article><span>Mayor pérdida</span><strong>{loser ? <ProfileButton player={loser} onOpen={onOpenProfile}>{loser.nickname || loser.name}</ProfileButton> : "—"}</strong><b className="negative">{loser ? money(result(loser)) : "—"}</b></article><article><span>Más recompras</span><strong>{game.legacy ? "Sin detalle" : mostRebuys ? <ProfileButton player={mostRebuys} onOpen={onOpenProfile}>{mostRebuys.nickname || mostRebuys.name}</ProfileButton> : "—"}</strong><b>{game.legacy ? "Dato no disponible" : mostRebuys ? `${mostRebuys.movements.filter((m) => m.type === "rebuy").length} recompras` : "—"}</b></article><article><span>Total jugado</span><strong>{game.legacy ? "—" : formatAmount(total, game.mode)}</strong><b>{game.players.length} jugadores</b></article><article><span>Duración total</span><strong>{game.legacy ? "Histórica" : <ElapsedTime start={game.startedAt} end={game.endedAt}/>}</strong><b>{time(game.startedAt)} {game.legacy ? "" : `— ${game.endedAt ? time(game.endedAt) : "En vivo"}`}</b></article></div><div className="results-panel"><div className="panel-title"><div><h3>Ranking de resultados</h3><span>Ganancia y pérdida neta por jugador</span></div></div><MotionList className="ranking-list" order={JSON.stringify(ranking.map(p=>p.id))}>{ranking.map((player, index) => { const value = result(player); return <div className="ranking-row" key={player.id} data-motion-id={player.id}><span className={`rank ${index === 0 ? "first" : ""}`}>{index + 1}</span><div className="cashout-player"><ProfileButton player={player} onOpen={onOpenProfile} className="ranking-profile-button"><ProfileAvatar name={player.nickname || player.name} url={avatarUrlForPlayer(player)} /><strong>{player.nickname || player.name}</strong></ProfileButton><small>{game.legacy ? "Resultado importado" : `Invirtió ${money(invested(player))}`}</small></div><div className="bar-track"><span className={value >= 0 ? "gain" : "loss"} style={{ width: `${Math.max(6, (Math.abs(value) / maxAbs) * 100)}%` }} /></div><strong className={value > 0 ? "positive" : value < 0 ? "negative" : "neutral"}>{value > 0 ? "+" : ""}<MotionNumber value={value} format={money} enter /></strong></div>; })}</MotionList></div><div className="summary-footer">{canEdit && <button className="secondary" onClick={onReopen}>Reabrir para corregir</button>}<span>{game.mode === "temporary" ? "Temporal: no se guarda. Se pierde al recargar o cerrar." : game.mode === "cash" ? "Guardada en el registro exclusivo CASHGAME." : game.legacy ? "Leída desde CasaLindaPoker-Leaderboard." : "Guardada automáticamente en el historial de fichas."}</span></div></section>;
}

function ProfileButton({ player, onOpen, className = "", children }: { player: Player; onOpen?: (player: Player) => void; className?: string; children: React.ReactNode }) {
  if (!onOpen) return <span className={className}>{children}</span>;
  const label = `Ver perfil de ${player.nickname || player.name}`;
  return <button type="button" className={`player-profile-button ${className}`} aria-label={label} title={label} onClick={(event) => { event.stopPropagation(); onOpen(player); }}>{children}</button>;
}

function ProfileAvatar({ name, url, large = false }: { name: string; url?: string; large?: boolean }) {
  const size = large ? 43 : 34;
  return <span data-tone={name.codePointAt(0)! % 4} className={`avatar ${large ? "" : "small"} profile-avatar`}>{url ? <Image src={url} alt={`Foto de ${name}`} width={size} height={size} unoptimized /> : name.slice(0, 1).toUpperCase()}</span>;
}
