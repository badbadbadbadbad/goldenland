import { config } from "./config.js";
import { getJson, request } from "./http.js";
import type { Disk, Show } from "./library.js";

interface SonarrSeries {
  id: number;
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
      id: s.id,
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

// --- deleting ---

interface HistoryRecord {
  downloadId?: string;
  episode?: { seasonNumber: number };
}

// Torrent hash -> seasons of this series it delivered, from Sonarr's history.
export async function getSeriesTorrents(seriesId: number): Promise<Map<string, Set<number>>> {
  const records = await getJson<HistoryRecord[]>(
    `${config.sonarr.url}/api/v3/history/series?seriesId=${seriesId}&includeEpisode=true`,
    headers(),
  );
  const torrents = new Map<string, Set<number>>();
  for (const r of records) {
    if (!r.downloadId) continue;
    const hash = r.downloadId.toLowerCase();
    if (!torrents.has(hash)) torrents.set(hash, new Set());
    if (r.episode) torrents.get(hash)!.add(r.episode.seasonNumber);
  }
  return torrents;
}

export async function deleteSeries(seriesId: number): Promise<void> {
  await request(
    "DELETE",
    `${config.sonarr.url}/api/v3/series/${seriesId}?deleteFiles=true&addImportListExclusion=false`,
    headers(),
  );
}

// Deletes one season's files and unmonitors it, so Sonarr doesn't download it again.
export async function deleteSeason(seriesId: number, season: number): Promise<void> {
  const base = config.sonarr.url;
  const episodes = await getJson<{ id: number }[]>(
    `${base}/api/v3/episode?seriesId=${seriesId}&seasonNumber=${season}`,
    headers(),
  );
  if (episodes.length) {
    await request("PUT", `${base}/api/v3/episode/monitor`, headers(), {
      episodeIds: episodes.map((e) => e.id),
      monitored: false,
    });
  }
  const series = await getJson<{ seasons: { seasonNumber: number; monitored: boolean }[] }>(
    `${base}/api/v3/series/${seriesId}`,
    headers(),
  );
  const target = series.seasons.find((s) => s.seasonNumber === season);
  if (target?.monitored) {
    target.monitored = false;
    await request("PUT", `${base}/api/v3/series/${seriesId}`, headers(), series);
  }
  const files = await getJson<{ id: number; seasonNumber: number }[]>(
    `${base}/api/v3/episodefile?seriesId=${seriesId}`,
    headers(),
  );
  const ids = files.filter((f) => f.seasonNumber === season).map((f) => f.id);
  if (ids.length) {
    await request("DELETE", `${base}/api/v3/episodefile/bulk`, headers(), { episodeFileIds: ids });
  }
}

// Same as Wanted → Missing → Search All in the Sonarr UI (monitored episodes only).
export async function searchMissingEpisodes(): Promise<void> {
  await request("POST", `${config.sonarr.url}/api/v3/command`, headers(), {
    name: "MissingEpisodeSearch",
    monitored: true,
  });
}
