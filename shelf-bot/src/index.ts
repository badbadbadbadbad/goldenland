import { Client, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder } from "discord.js";
import { config } from "./config.js";
import { buildDigest } from "./shelf.js";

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
];

async function postDigest(): Promise<void> {
  const channel = await client.channels.fetch(config.shelfChannelId);
  if (!channel?.isSendable()) throw new Error("Shelf channel not found or not writable");
  await channel.send(await buildDigest());
}

// Daily post at DIGEST_TIME in the container's time zone (TZ=Europe/Berlin).
function scheduleDaily(): void {
  const [h, m] = config.digestTime.split(":").map(Number);
  const now = new Date();
  const next = new Date(now);
  next.setHours(h, m, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  setTimeout(async () => {
    try {
      await postDigest();
    } catch (err) {
      console.error("Daily digest failed:", err);
    }
    scheduleDaily();
  }, next.getTime() - now.getTime());
  console.log(`Next digest: ${next.toString()}`);
}

client.once(Events.ClientReady, async (c) => {
  const guild = await c.guilds.fetch(config.guildId);
  await guild.commands.set(commands.map((cmd) => cmd.toJSON()));
  console.log(`Logged in as ${c.user.tag}`);
  scheduleDaily();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "shelf") return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await interaction.editReply(await buildDigest());
  } catch (err) {
    await interaction.editReply(`Couldn't build the shelf: ${(err as Error).message}`);
  }
});

await client.login(config.discordToken);
