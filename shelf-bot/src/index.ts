import { Client, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder } from "discord.js";
import { config } from "./config.js";
import { digestTable } from "./digest.js";
import { searchMissingMovies } from "./radarr.js";
import { removeAutocomplete, removeButton, removeCommand, removeCommands } from "./remove.js";
import { buildDigest } from "./shelf.js";
import { searchMissingEpisodes } from "./sonarr.js";

for (const [name, value] of Object.entries({
  DISCORD_TOKEN: config.discordToken,
  GUILD_ID: config.guildId,
  SHELF_CHANNEL_ID: config.shelfChannelId,
})) {
  if (!value) throw new Error(`Missing environment variable ${name}`);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const commands = [
  new SlashCommandBuilder().setName("shelf").setDescription("What's on goldenland right now"),
  ...removeCommands,
];

// Daily post, skipped when the table (titles, seasons, sizes, watch colors) is
// the same as in the bot's previous digest. Date and free space are ignored.
async function postDigest(): Promise<void> {
  const channel = await client.channels.fetch(config.shelfChannelId);
  if (!channel?.isSendable() || !("messages" in channel)) throw new Error("Shelf channel not found or not writable");
  const digest = await buildDigest();

  const recent = await channel.messages.fetch({ limit: 50 });
  const last = recent.find((m) => m.author.id === client.user?.id && digestTable(m.content) !== null);
  if (last && digestTable(last.content) === digestTable(digest)) {
    console.log("Digest unchanged since last post, skipping");
    return;
  }
  await channel.send(digest);
}

// Wanted → Search All in Sonarr and Radarr, every N days. Based on the date,
// so container restarts don't shift or skip the rhythm.
async function searchMissing(): Promise<void> {
  const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000);
  if (day % config.missingSearchEveryDays !== 0) return;
  await Promise.all([
    searchMissingEpisodes().then(() => console.log("Started Sonarr missing-episode search")),
    searchMissingMovies().then(() => console.log("Started Radarr missing-movie search")),
  ]);
}

// Runs fn every day at HH:MM in the container's time zone (TZ=Europe/Berlin).
function daily(name: string, time: string, fn: () => Promise<void>): void {
  const [h, m] = time.split(":").map(Number);
  const now = new Date();
  const next = new Date(now);
  next.setHours(h, m, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  setTimeout(async () => {
    try {
      await fn();
    } catch (err) {
      console.error(`${name} failed:`, err);
    }
    daily(name, time, fn);
  }, next.getTime() - now.getTime());
  console.log(`Next ${name}: ${next.toString()}`);
}

client.once(Events.ClientReady, async (c) => {
  const guild = await c.guilds.fetch(config.guildId);
  await guild.commands.set(commands.map((cmd) => cmd.toJSON()));
  console.log(`Logged in as ${c.user.tag}`);
  daily("digest", config.digestTime, postDigest);
  daily("missing-search check", config.missingSearchTime, searchMissing);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      await removeAutocomplete(interaction);
    } else if (interaction.isButton() && interaction.customId.startsWith("rm:")) {
      await removeButton(interaction);
    } else if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "shelf") {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
          await interaction.editReply(await buildDigest());
        } catch (err) {
          await interaction.editReply(`Couldn't build the shelf: ${(err as Error).message}`);
        }
      } else if (interaction.commandName === "remove" || interaction.commandName === "delete") {
        await removeCommand(interaction);
      }
    }
  } catch (err) {
    console.error("Interaction failed:", err);
  }
});

await client.login(config.discordToken);
