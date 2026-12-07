// /remove and /delete: fully delete a show, one season of a show, or a movie.
// Library files via Sonarr/Radarr, plus the matching torrents and their data in
// qBittorrent (hardlinks mean the space is only freed once both copies are gone).
import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { config } from "./config.js";
import { gb, seasonLabel } from "./digest.js";
import { refreshLibrary } from "./jellyfin.js";
import type { Library } from "./library.js";
import { deleteTorrents, existingTorrents } from "./qbit.js";
import { deleteMovie, getMovieTorrents } from "./radarr.js";
import { cachedLibrary, clearCache } from "./shelf.js";
import { deleteSeason, deleteSeries, getSeriesTorrents } from "./sonarr.js";

export const removeCommands = ["remove", "delete"].map((name) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription("Delete a show, a season or a movie from goldenland")
    .addStringOption((o) =>
      o.setName("title").setDescription("Show or movie").setRequired(true).setAutocomplete(true),
    )
    .addIntegerOption((o) =>
      o.setName("season").setDescription("Only this season (empty = whole show)").setMinValue(0).setAutocomplete(true),
    ),
);

type Target =
  | { kind: "show"; id: number; title: string; season: number | null }
  | { kind: "movie"; id: number; title: string };

interface Plan {
  target: Target;
  label: string;
  bytes: number;
  episodes: number;
  hashes: string[];          // torrents to delete
  otherSeasons: number[];    // seasons that share those torrents (season deletes only)
  userId: string;
}

const pending = new Map<string, Plan>();

// --- autocomplete -----------------------------------------------------------

export async function removeAutocomplete(i: AutocompleteInteraction): Promise<void> {
  try {
    const lib = await cachedLibrary();
    const focused = i.options.getFocused(true);
    if (focused.name === "title") {
      const q = String(focused.value).toLowerCase();
      const items = [
        ...lib.shows.map((s) => ({ name: `📺 ${s.title}`, value: `s:${s.id}`, bytes: s.bytes })),
        ...lib.movies.map((m) => ({ name: `🎬 ${m.title} (${m.year})`, value: `m:${m.id}`, bytes: m.bytes })),
      ]
        .filter((x) => x.name.toLowerCase().includes(q))
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 25)
        .map((x) => ({ name: `${x.name}   ${gb(x.bytes)}`.slice(0, 100), value: x.value }));
      await i.respond(items);
    } else {
      const show = findShow(lib, i.options.getString("title") ?? "");
      await i.respond(
        (show?.seasons ?? []).slice(0, 25).map((s) => ({ name: `${seasonLabel(s.number)}   ${gb(s.bytes)}`, value: s.number })),
      );
    }
  } catch (err) {
    console.error("Autocomplete failed:", err);
    await i.respond([]).catch(() => {});
  }
}

function findShow(lib: Library, value: string) {
  return lib.shows.find((s) => `s:${s.id}` === value || s.title.toLowerCase() === value.toLowerCase());
}
function findMovie(lib: Library, value: string) {
  return lib.movies.find((m) => `m:${m.id}` === value || m.title.toLowerCase() === value.toLowerCase());
}

// --- command: build the plan and ask for confirmation -------------------------

export async function removeCommand(i: ChatInputCommandInteraction): Promise<void> {
  if (!config.allowedUserIds.includes(i.user.id)) {
    await i.reply({ content: "You're not allowed to delete things here.", flags: MessageFlags.Ephemeral });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const lib = await cachedLibrary(true);
    const value = i.options.getString("title", true);
    const season = i.options.getInteger("season");
    const plan = await buildPlan(lib, value, season, i.user.id);
    if (typeof plan === "string") {
      await i.editReply(plan);
      return;
    }
    const id = randomUUID();
    pending.set(id, plan);
    setTimeout(() => pending.delete(id), 10 * 60_000);
    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`rm:yes:${id}`).setLabel("Delete").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`rm:no:${id}`).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
    );
    await i.editReply({ content: describe(plan), components: [buttons] });
  } catch (err) {
    await i.editReply(`Couldn't prepare that: ${(err as Error).message}`);
  }
}

async function buildPlan(lib: Library, value: string, season: number | null, userId: string): Promise<Plan | string> {
  const show = value.startsWith("m:") ? undefined : findShow(lib, value);
  if (show) {
    const torrents = await getSeriesTorrents(show.id);
    if (season === null) {
      return {
        target: { kind: "show", id: show.id, title: show.title, season: null },
        label: `${show.title} (all seasons)`,
        bytes: show.bytes,
        episodes: show.seasons.reduce((n, s) => n + s.files, 0),
        hashes: await existingTorrents([...torrents.keys()]),
        otherSeasons: [],
        userId,
      };
    }
    const s = show.seasons.find((x) => x.number === season);
    if (!s) return `${show.title} has no ${seasonLabel(season)} on disk.`;
    const related = [...torrents].filter(([, seasons]) => seasons.has(season));
    const hashes = await existingTorrents(related.map(([h]) => h));
    const others = new Set<number>();
    for (const [h, seasons] of related) {
      if (hashes.includes(h)) seasons.forEach((x) => x !== season && others.add(x));
    }
    return {
      target: { kind: "show", id: show.id, title: show.title, season },
      label: `${show.title} ${seasonLabel(season)}`,
      bytes: s.bytes,
      episodes: s.files,
      hashes,
      otherSeasons: [...others].sort((a, b) => a - b),
      userId,
    };
  }

  const movie = findMovie(lib, value);
  if (movie) {
    return {
      target: { kind: "movie", id: movie.id, title: movie.title },
      label: `${movie.title} (${movie.year})`,
      bytes: movie.bytes,
      episodes: 0,
      hashes: await existingTorrents(await getMovieTorrents(movie.id)),
      otherSeasons: [],
      userId,
    };
  }
  return "Couldn't find that. Pick a title from the suggestions.";
}

function describe(p: Plan): string {
  const lines = [`Delete **${p.label}**?`];
  const what = p.episodes ? `${p.episodes} episode${p.episodes > 1 ? "s" : ""}, ${gb(p.bytes)}` : gb(p.bytes);
  lines.push(what);
  lines.push(
    p.hashes.length
      ? `${p.hashes.length} torrent${p.hashes.length > 1 ? "s" : ""} will be removed too`
      : "No torrents left to remove",
  );
  if (p.otherSeasons.length) {
    lines.push(
      `⚠️ ${p.hashes.length > 1 ? "Those torrents also cover" : "That torrent also has"} ` +
        `${p.otherSeasons.map(seasonLabel).join(", ")}. ` +
        "Those stay in the library but stop seeding.",
    );
  }
  return lines.join("\n");
}

// --- buttons: run or cancel -------------------------------------------------

export async function removeButton(i: ButtonInteraction): Promise<void> {
  const [, action, id] = i.customId.split(":");
  const plan = pending.get(id);
  if (!plan) {
    await i.update({ content: "This expired. Run the command again.", components: [] });
    return;
  }
  if (i.user.id !== plan.userId) {
    await i.reply({ content: "That's someone else's request.", flags: MessageFlags.Ephemeral });
    return;
  }
  pending.delete(id);
  if (action !== "yes") {
    await i.update({ content: "Cancelled.", components: [] });
    return;
  }

  await i.update({ content: `Deleting ${plan.label}…`, components: [] });
  try {
    await execute(plan);
    await i.editReply(`Deleted ${plan.label}.`);
    const channel = await i.client.channels.fetch(config.shelfChannelId);
    if (channel?.isSendable()) {
      await channel.send(`🗑️ ${i.user.displayName} removed ${plan.label} (${gb(plan.bytes)})`);
    }
  } catch (err) {
    await i.editReply(`Something went wrong while deleting ${plan.label}: ${(err as Error).message}`);
  }
}

async function execute(p: Plan): Promise<void> {
  // Library first: if that fails, the torrents stay untouched.
  const t = p.target;
  if (t.kind === "movie") await deleteMovie(t.id);
  else if (t.season === null) await deleteSeries(t.id);
  else await deleteSeason(t.id, t.season);

  await deleteTorrents(p.hashes);
  clearCache();
  await refreshLibrary().catch((err) => console.error("Jellyfin refresh failed:", err));
}
