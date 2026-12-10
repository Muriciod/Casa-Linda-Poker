"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clubHref, readClubRoute, type ClubRoute } from "../lib/club-routes";

const archiveKey = "casa-linda:historial";
const accessKey = "casa-linda:acceso";
const historyKey = "casaLindaClub";

type Archive = { mode: "chips" | "cash"; search: string; scroll: number };
type Access = "entry" | "viewer" | "admin";

const defaultArchive: Archive = { mode: "chips", search: "", scroll: 0 };

function readArchive(): Archive {
  try {
    const stored: Partial<Archive> = JSON.parse(sessionStorage.getItem(archiveKey) || "{}");
    return {
      mode: stored.mode === "cash" ? "cash" : "chips",
      search: typeof stored.search === "string" ? stored.search : "",
      scroll: typeof stored.scroll === "number" && Number.isFinite(stored.scroll) ? Math.max(0, stored.scroll) : 0,
    };
  } catch { return defaultArchive; }
}

export function readClubAccess(): Access {
  try {
    const access = sessionStorage.getItem(accessKey);
    return access === "admin" || access === "viewer" ? access : "entry";
  } catch { return "entry"; }
}

export function rememberClubAccess(access: Access) {
  try { sessionStorage.setItem(accessKey, access); } catch { /* storage blocked */ }
}

export function useClubNavigation(ready: boolean, resetControls: () => void) {
  const [route, setRoute] = useState<ClubRoute>({ view: "home" });
  const [fromProfile, setFromProfile] = useState(false);
  const [archive, setArchive] = useState(defaultArchive);
  const currentRoute = useRef<ClubRoute>({ view: "home" });
  const archiveState = useRef(defaultArchive);

  function saveArchive(patch: Partial<Archive>) {
    archiveState.current = { ...archiveState.current, ...patch };
    try { sessionStorage.setItem(archiveKey, JSON.stringify(archiveState.current)); } catch { /* storage blocked */ }
  }

  function updateArchive(patch: Partial<Pick<Archive, "mode" | "search">>) {
    saveArchive({ ...patch, scroll: 0 });
    setArchive(archiveState.current);
    if (currentRoute.current.view === "history") window.scrollTo(0, 0);
  }

  useEffect(() => {
    archiveState.current = readArchive();
    setArchive(archiveState.current);
    const initial = readClubRoute(window.location.search);
    setFromProfile(Boolean(window.history.state?.casaLindaFromProfile));
    currentRoute.current = initial;
    setRoute(initial);
    window.history.replaceState({ ...window.history.state, [historyKey]: true }, "");
    const scrollRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";

    const rememberScroll = () => {
      if (currentRoute.current.view === "history") saveArchive({ scroll: window.scrollY });
    };
    const traverse = (event: PopStateEvent) => {
      // These entries render the same App Router page. Let the framework handle any other entries.
      if (!event.state?.[historyKey]) return;
      event.stopImmediatePropagation();
      rememberScroll();
      setFromProfile(Boolean(event.state.casaLindaFromProfile));
      const next = readClubRoute(window.location.search);
      currentRoute.current = next;
      resetControls();
      setRoute(next);
    };
    window.addEventListener("pagehide", rememberScroll);
    window.addEventListener("popstate", traverse, true);
    return () => {
      window.history.scrollRestoration = scrollRestoration;
      window.removeEventListener("pagehide", rememberScroll);
      window.removeEventListener("popstate", traverse, true);
    };
  }, [resetControls]);

  useLayoutEffect(() => {
    if (ready) window.scrollTo(0, route.view === "history" ? archiveState.current.scroll : 0);
  }, [route, ready]);

  function go(next: Exclude<ClubRoute, { view: "invalid" }>, { replace = false }: { replace?: boolean } = {}) {
    const href = clubHref(next);
    if (href === window.location.pathname + window.location.search) return;
    if (currentRoute.current.view === "history") saveArchive({ scroll: window.scrollY });
    const previous = currentRoute.current;
    const fromProfile = previous.view === "stats" && Boolean(previous.id) && (next.view === "live" || next.view === "summary");
    const state = { ...window.history.state, [historyKey]: true, casaLindaFromProfile: fromProfile };
    setFromProfile(fromProfile);
    if (replace) window.history.replaceState(state, "", href);
    else window.history.pushState(state, "", href);
    currentRoute.current = next;
    resetControls();
    setRoute(next);
  }

  return { route, go, archive, updateArchive, fromProfile };
}
