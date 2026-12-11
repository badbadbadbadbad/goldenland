import { config } from "./config.js";
import { getJson, request } from "./http.js";
import type { Movie } from "./library.js";

interface RadarrMovie {
  id: number;
  title: string;
  year: number;
  path: string;
  hasFile?: boolean;
  sizeOnDisk?: number;
  statistics?: { movieFileCount?: number; sizeOnDisk?: number };
}

export async function getMovies(): Promise<Movie[]> {
  const movies = await getJson<RadarrMovie[]>(`${config.radarr.url}/api/v3/movie`, {
    "X-Api-Key": config.radarr.key,
  });
  return movies
    .filter((m) => m.hasFile ?? (m.statistics?.movieFileCount ?? 0) > 0)
    .map((m) => ({
      id: m.id,
      title: m.title,
      year: m.year,
      path: m.path,
      bytes: m.statistics?.sizeOnDisk ?? m.sizeOnDisk ?? 0,
      watch: "none" as const,
    }));
}

const headers = () => ({ "X-Api-Key": config.radarr.key });

export async function getMovieTorrents(movieId: number): Promise<string[]> {
  const records = await getJson<{ downloadId?: string }[]>(
    `${config.radarr.url}/api/v3/history/movie?movieId=${movieId}`,
    headers(),
  );
  return [...new Set(records.flatMap((r) => (r.downloadId ? [r.downloadId.toLowerCase()] : [])))];
}

export async function deleteMovie(movieId: number): Promise<void> {
  await request(
    "DELETE",
    `${config.radarr.url}/api/v3/movie/${movieId}?deleteFiles=true&addImportExclusion=false`,
    headers(),
  );
}

// Same as Wanted → Missing → Search All in the Radarr UI (monitored movies only).
export async function searchMissingMovies(): Promise<void> {
  await request("POST", `${config.radarr.url}/api/v3/command`, headers(), {
    name: "MissingMoviesSearch",
    filterKey: "monitored",
    filterValue: "true",
  });
}
