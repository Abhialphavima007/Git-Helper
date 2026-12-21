import type { QueryClient } from "@tanstack/react-query";

const azureKeys = new Set(["branches", "commits", "azure-history", "prs", "pr", "threads", "azure-compare"]);

// Refresh every derived view, including inactive history/compare caches.
// Keep the fetch query separate so invalidation cannot trigger a fetch loop.
export function refreshRepoViews(qc: QueryClient, root?: string | null) {
  return qc.invalidateQueries({
    predicate: ({ queryKey }) => {
      const key = String(queryKey[0]);
      return azureKeys.has(key) ||
        ((key.startsWith("local-") || key.startsWith("file-detail-") || key === "branch-commits") && key !== "local-sync" &&
          (!root || queryKey[1] === root));
    },
  });
}
