import { renderDigest } from "./digest.js";
import { applyWatchStatus } from "./jellyfin.js";
import type { Library } from "./library.js";
import { getMovies } from "./radarr.js";
import { getDisk, getShows } from "./sonarr.js";

export async function loadLibrary(): Promise<Library> {
  const [shows, movies, disk] = await Promise.all([getShows(), getMovies(), getDisk().catch(() => null)]);
  const lib: Library = { shows, movies, disk };
  try {
    await applyWatchStatus(lib);
  } catch (err) {
    console.error("Jellyfin watch status unavailable:", err);
  }
  return lib;
}

export async function buildDigest(): Promise<string> {
  return renderDigest(await loadLibrary());
}

// Titles and sizes only, cached briefly so autocomplete stays fast while typing.
let cache: { lib: Library; at: number } | null = null;

export async function cachedLibrary(fresh = false): Promise<Library> {
  if (fresh || !cache || Date.now() - cache.at > 60_000) {
    const [shows, movies] = await Promise.all([getShows(), getMovies()]);
    cache = { lib: { shows, movies, disk: null }, at: Date.now() };
  }
  return cache.lib;
}

export function clearCache(): void {
  cache = null;
}
