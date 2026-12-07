// Watch status from Jellyfin, matched to Sonarr/Radarr items by file path.
// Jellyfin and the *arr apps see the media under the same /data/media paths.
import { config } from "./config.js";
import { getJson } from "./http.js";
import type { Library, Watch } from "./library.js";

interface JfItem {
  Type: "Episode" | "Movie";
  Path?: string;
  ParentIndexNumber?: number;
  UserData?: { Played?: boolean; PlaybackPositionTicks?: number };
}

const headers = () => ({ Authorization: `MediaBrowser Token="${config.jellyfin.key}"` });

function userState(items: JfItem[]): Watch {
  if (items.length === 0) return "none";
  const played = items.filter((i) => i.UserData?.Played).length;
  const started = items.some((i) => !i.UserData?.Played && (i.UserData?.PlaybackPositionTicks ?? 0) > 0);
  if (played === items.length) return "done";
  if (played > 0 || started) return "progress";
  return "none";
}

// Yellow if anyone is partway through, green if someone finished and nobody is partway.
function combine(states: Watch[]): Watch {
  if (states.includes("progress")) return "progress";
  if (states.includes("done")) return "done";
  return "none";
}

const inFolder = (path: string | undefined, folder: string) => !!path && path.startsWith(folder + "/");

export async function applyWatchStatus(lib: Library): Promise<void> {
  const users = await getJson<{ Id: string }[]>(`${config.jellyfin.url}/Users`, headers());
  const perUser = await Promise.all(
    users.map((u) =>
      getJson<{ Items: JfItem[] }>(
        `${config.jellyfin.url}/Items?userId=${u.Id}&IncludeItemTypes=Episode,Movie&Recursive=true` +
          `&Fields=Path&IsMissing=false&EnableTotalRecordCount=false`,
        headers(),
      ).then((r) => r.Items),
    ),
  );

  for (const show of lib.shows) {
    for (const season of show.seasons) {
      season.watch = combine(
        perUser.map((items) =>
          userState(
            items.filter(
              (i) => i.Type === "Episode" && i.ParentIndexNumber === season.number && inFolder(i.Path, show.path),
            ),
          ),
        ),
      );
    }
  }
  for (const movie of lib.movies) {
    movie.watch = combine(
      perUser.map((items) => userState(items.filter((i) => i.Type === "Movie" && inFolder(i.Path, movie.path)))),
    );
  }
}

export async function refreshLibrary(): Promise<void> {
  await fetch(`${config.jellyfin.url}/Library/Refresh`, {
    method: "POST",
    headers: headers(),
    signal: AbortSignal.timeout(15_000),
  });
}
