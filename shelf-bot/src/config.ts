function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export const config = {
  discordToken: process.env.DISCORD_TOKEN ?? "",
  guildId: process.env.GUILD_ID ?? "",
  shelfChannelId: process.env.SHELF_CHANNEL_ID ?? "",
  allowedUserIds: (process.env.ALLOWED_USER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  digestTime: process.env.DIGEST_TIME ?? "20:00",
  missingSearchTime: process.env.MISSING_SEARCH_TIME ?? "04:00",
  missingSearchEveryDays: Number(process.env.MISSING_SEARCH_EVERY_DAYS ?? "3"),
  sonarr: { url: process.env.SONARR_URL ?? "http://sonarr:8989", key: required("SONARR_API_KEY") },
  radarr: { url: process.env.RADARR_URL ?? "http://radarr:7878", key: required("RADARR_API_KEY") },
  qbit: {
    url: process.env.QBIT_URL ?? "http://gluetun:8080",
    username: process.env.QBIT_USERNAME ?? "",
    password: process.env.QBIT_PASSWORD ?? "",
  },
  jellyfin: { url: process.env.JELLYFIN_URL ?? "http://jellyfin:8096", key: required("JELLYFIN_API_KEY") },
};
