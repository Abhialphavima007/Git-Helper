import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type StoredRepo } from "../api/client";
import { useIsMutating, useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection } from "./ConnectionContext";
import { refreshRepoViews } from "../lib/repoRefresh";

interface LocalRepoContextValue {
  ready: boolean; // finished the initial probe
  localEnabled: boolean; // false on hosted deployments (desktop-only feature)
  open: boolean; // a repo is currently selected
  root: string | null;
  name: string | null;
  repos: StoredRepo[]; // all known (cloned/opened) repos
  refreshRepos: () => Promise<void>;
  openRepo: (path: string) => Promise<void>; // open a folder → registers + selects it
  selectRepo: (root: string) => Promise<void>; // switch to an already-known repo
  removeRepo: (root: string) => Promise<void>; // forget a repo (keeps files)
  close: () => Promise<void>; // deselect (repo stays in the list)
  syncing: boolean;
  lastFetched: number | null;
  syncError: Error | null;
  sync: () => Promise<void>;
}

const Ctx = createContext<LocalRepoContextValue | null>(null);

export function LocalRepoProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const connection = useConnection();
  const networkBusy = useIsMutating({ mutationKey: ["local-network"] }) > 0;
  const [ready, setReady] = useState(false);
  const [localEnabled, setLocalEnabled] = useState(true);
  const [repos, setRepos] = useState<StoredRepo[]>([]);
  const [current, setCurrent] = useState<{ root: string; name: string } | null>(null);

  const syncQuery = useQuery({
    queryKey: ["local-sync", current?.root, connection.org, connection.project, connection.connected],
    queryFn: async ({ signal }) => {
      const root = current!.root;
      try {
        const state = await api.local.fetch(root, signal);
        if (signal.aborted) throw new Error("Repository refresh cancelled.");
        qc.setQueryData(["local-state", root], state);
        return Date.now();
      } finally {
        // Local edits and history still need refreshing when the remote is offline.
        if (!signal.aborted) await refreshRepoViews(qc, root);
      }
    },
    enabled: ready && localEnabled && !!current && connection.ready && !networkBusy,
    retry: false,
    staleTime: 30_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: networkBusy ? false : 60_000,
  });

  // The local origin identifies the Azure repository; avoid comparing a local
  // checkout with the unrelated first repository selected on connection.
  useEffect(() => {
    const origin = repos.find((r) => r.root === current?.root)?.origin;
    if (!origin || !connection.connected) return;
    if (origin.org.toLowerCase() !== connection.org?.toLowerCase() ||
        origin.project.toLowerCase() !== connection.project?.toLowerCase()) return;
    const match = connection.repos.find((r) => r.name.toLowerCase() === origin.repo.toLowerCase());
    if (match) connection.selectRepo(match.id);
  }, [current?.root, repos, connection.connected, connection.org, connection.project, connection.repos]);

  async function sync() {
    const result = await syncQuery.refetch({ cancelRefetch: false });
    if (result.error) throw result.error;
  }

  async function cancelLocalReads() {
    await qc.cancelQueries({ predicate: ({ queryKey }) =>
      String(queryKey[0]).startsWith("local-") || queryKey[0] === "branch-commits" ||
      String(queryKey[0]).startsWith("file-detail-") });
  }

  // On load, check whether local mode is available in this deployment; if so,
  // restore the known-repo list and re-select the last opened one (so a cloned
  // repo is always there without cloning again).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await api.getConfig();
        if (cancelled) return;
        setLocalEnabled(cfg.localEnabled);
        if (!cfg.localEnabled) return; // hosted: no local repos

        const list = await api.local.listRepos();
        if (cancelled) return;
        setRepos(list.repos);

        const activeRoot = list.current ?? list.lastOpened;
        if (activeRoot) {
          const hit = list.repos.find((r) => r.root === activeRoot);
          if (hit) {
            // Ensure the server session points at it (survives restarts).
            if (!list.current) await api.local.select(hit.root);
            if (!cancelled) setCurrent({ root: hit.root, name: hit.name });
          }
        }
      } catch {
        /* nothing stored / config unavailable */
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshRepos() {
    const list = await api.local.listRepos();
    setRepos(list.repos);
  }

  async function openRepo(path: string) {
    await cancelLocalReads();
    const res = await api.local.open(path);
    setCurrent({ root: res.root, name: res.name });
    await refreshRepos();
  }

  async function selectRepo(root: string) {
    await cancelLocalReads();
    const res = await api.local.select(root);
    setCurrent({ root: res.root, name: res.name });
    await refreshRepos();
  }

  async function removeRepo(root: string) {
    const list = await api.local.remove(root);
    setRepos(list.repos);
    if (current?.root === root) setCurrent(null);
  }

  async function close() {
    await cancelLocalReads();
    await api.local.close();
    setCurrent(null);
  }

  const value = useMemo<LocalRepoContextValue>(
    () => ({
      ready,
      localEnabled,
      open: !!current,
      root: current?.root ?? null,
      name: current?.name ?? null,
      repos,
      refreshRepos,
      openRepo,
      selectRepo,
      removeRepo,
      close,
      syncing: syncQuery.isFetching,
      lastFetched: syncQuery.data ?? null,
      syncError: syncQuery.error,
      sync,
    }),
    [ready, localEnabled, current, repos, syncQuery.isFetching, syncQuery.data, syncQuery.error, connection.org, connection.project, connection.connected]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLocalRepo(): LocalRepoContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useLocalRepo must be used within LocalRepoProvider");
  return ctx;
}
