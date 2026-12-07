// qBittorrent Web API with a login session (the bot is not on localhost).
import { config } from "./config.js";

let cookie = "";

async function login(): Promise<void> {
  const res = await fetch(`${config.qbit.url}/api/v2/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: config.qbit.username, password: config.qbit.password }),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok || text.trim() === "Fails.") throw new Error("qBittorrent login failed, check QBIT_USERNAME/QBIT_PASSWORD");
  cookie = (res.headers.getSetCookie()[0] ?? "").split(";")[0];
}

async function call(path: string, form?: Record<string, string>): Promise<Response> {
  const send = () =>
    fetch(`${config.qbit.url}/api/v2/${path}`, {
      method: form ? "POST" : "GET",
      headers: { Cookie: cookie, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
      body: form ? new URLSearchParams(form) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  if (!cookie) await login();
  let res = await send();
  if (res.status === 403) {
    await login();
    res = await send();
  }
  if (!res.ok) throw new Error(`qBittorrent ${path}: ${res.status} ${res.statusText}`);
  return res;
}

// Which of these hashes are still in qBittorrent.
export async function existingTorrents(hashes: string[]): Promise<string[]> {
  if (!hashes.length) return [];
  const res = await call(`torrents/info?hashes=${hashes.join("|")}`);
  const torrents = (await res.json()) as { hash: string }[];
  return torrents.map((t) => t.hash.toLowerCase());
}

export async function deleteTorrents(hashes: string[]): Promise<void> {
  if (!hashes.length) return;
  await call("torrents/delete", { hashes: hashes.join("|"), deleteFiles: "true" });
}
