// Shared data shapes for what's on the HDD.

export type Watch = "none" | "progress" | "done";

export interface Season {
  number: number;
  files: number;   // episodes on disk
  total: number;   // episodes that exist for this season
  bytes: number;
  watch: Watch;
}

export interface Show {
  id: number;      // Sonarr series id
  title: string;
  path: string;    // series folder, e.g. /data/media/tv/The Bear
  bytes: number;
  seasons: Season[];
}

export interface Movie {
  id: number;      // Radarr movie id
  title: string;
  year: number;
  path: string;    // movie folder
  bytes: number;
  watch: Watch;
}

export interface Disk {
  free: number;
  total: number;
}

export interface Library {
  shows: Show[];
  movies: Movie[];
  disk: Disk | null;
}
