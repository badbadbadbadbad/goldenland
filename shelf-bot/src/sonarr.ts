import { config } from "./config.js";
import { getJson } from "./http.js";
import type { Disk, Show } from "./library.js";

interface SonarrSeries {
  title: string;
  path: string;
  statistics?: { sizeOnDisk: number };
  seasons: {
    seasonNumber: number;
    statistics?: { episodeFileCount: number; totalEpisodeCount: number; sizeOnDisk: number };
  }[];
}

const headers = () => ({ "X-Api-Key": config.sonarr.key });

export async function getShows(): Promise<Show[]> {
  const series = await getJson<SonarrSeries[]>(`${config.sonarr.url}/api/v3/series`, headers());
  return series
    .map((s) => ({
      title: s.title,
      path: s.path,
      bytes: s.statistics?.sizeOnDisk ?? 0,
      seasons: s.seasons
        .filter((se) => (se.statistics?.episodeFileCount ?? 0) > 0)
        .sort((a, b) => a.seasonNumber - b.seasonNumber)
        .map((se) => ({
          number: se.seasonNumber,
          files: se.statistics!.episodeFileCount,
          total: se.statistics!.totalEpisodeCount,
          bytes: se.statistics!.sizeOnDisk,
          watch: "none" as const,
        })),
    }))
    .filter((s) => s.seasons.length > 0);
}

// Free space of the drive that holds the media folders.
export async function getDisk(): Promise<Disk | null> {
  const disks = await getJson<{ path: string; freeSpace: number; totalSpace: number }[]>(
    `${config.sonarr.url}/api/v3/diskspace`,
    headers(),
  );
  const match = disks
    .filter((d) => "/data/media/tv".startsWith(d.path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return match ? { free: match.freeSpace, total: match.totalSpace } : null;
}
