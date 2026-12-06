import { config } from "./config.js";
import { getJson } from "./http.js";
import type { Movie } from "./library.js";

interface RadarrMovie {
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
      title: m.title,
      year: m.year,
      path: m.path,
      bytes: m.statistics?.sizeOnDisk ?? m.sizeOnDisk ?? 0,
      watch: "none" as const,
    }));
}
