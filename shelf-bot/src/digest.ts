// Renders the daily shelf message: date, fill bar, free space, then one
// monospace ANSI code block (colors show in Discord desktop, plain on phones).
import type { Disk, Library, Movie, Show, Watch } from "./library.js";

const LIMIT = 2000;   // Discord message length limit
const NAME_W = 27;    // name column width
const SIZE_W = 6;     // size column width, "916 GB"
const GIB = 1024 ** 3;

const ESC = "\u001b[";
const STYLE = { plain: "", total: "1;37", item: "0;30", done: "0;32", progress: "0;33" };
const paint = (text: string, code: string) => (code && text ? `${ESC}${code}m${text}${ESC}0m` : text);
const watchStyle = (w: Watch) => (w === "done" ? STYLE.done : w === "progress" ? STYLE.progress : STYLE.plain);

// Display width: CJK and emoji take two columns in a monospace font.
function charWidth(cp: number): number {
  if (cp >= 0x300 && cp <= 0x36f) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}
export const width = (s: string) => [...s].reduce((w, ch) => w + charWidth(ch.codePointAt(0)!), 0);

function fit(s: string, max: number): string {
  if (width(s) <= max) return s;
  let out = "";
  let w = 0;
  for (const ch of s) {
    const cw = charWidth(ch.codePointAt(0)!);
    if (w + cw > max - 1) break;
    out += ch;
    w += cw;
  }
  return out + "…";
}

export const gb = (bytes: number) => `${bytes > 0 ? Math.max(1, Math.round(bytes / GIB)) : 0} GB`;

export const seasonLabel = (n: number) => (n === 0 ? "SP" : `S${String(n).padStart(2, "0")}`);

// left: [text, style] segments; size is right-aligned in the last column
function row(left: [string, string][], size: string, sizeStyle: string): string {
  const leftWidth = width(left.map(([t]) => t).join(""));
  const pad = " ".repeat(Math.max(1, NAME_W - leftWidth));
  return left.map(([t, s]) => paint(t, s)).join("") + pad + paint(size.padStart(SIZE_W), sizeStyle);
}

function showLines(show: Show): string[] {
  const lines = [row([[fit(show.title, NAME_W - 1), STYLE.total]], gb(show.bytes), STYLE.total)];
  for (const s of show.seasons) {
    const label = seasonLabel(s.number);
    const count = s.files < s.total ? `  ${s.files}/${s.total} ep` : "";
    lines.push(row([["  ", STYLE.plain], [label, watchStyle(s.watch)], [count, STYLE.plain]], gb(s.bytes), STYLE.item));
  }
  return lines;
}

function movieLine(m: Movie): string {
  const name = fit(m.year ? `${m.title} (${m.year})` : m.title, NAME_W - 3);
  return row([["  ", STYLE.plain], [name, watchStyle(m.watch)]], gb(m.bytes), STYLE.item);
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function header(disk: Disk | null, now: Date): string {
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const lines = [`${WEEKDAYS[now.getDay()]}, ${dd}/${mm}/${now.getFullYear()}`];
  if (disk && disk.total > 0) {
    const used = (disk.total - disk.free) / disk.total;
    const filled = Math.min(10, Math.max(0, Math.round(used * 10)));
    const square = used >= 0.8 ? "🟥" : used >= 0.5 ? "🟨" : "🟩";
    lines.push(square.repeat(filled) + "⬛".repeat(10 - filled), `${gb(disk.free)} free`);
  }
  return lines.join("\n");
}

type Item = { show: Show; bytes: number } | { movie: Movie; bytes: number };

function compose(head: string, shown: Item[], rest: Item[]): string {
  const shows = shown.flatMap((i) => ("show" in i ? [i.show] : []));
  const movies = shown.flatMap((i) => ("movie" in i ? [i.movie] : []));
  const body: string[] = [];

  for (const s of shows) body.push(...showLines(s));
  if (movies.length) {
    if (body.length) body.push("");
    body.push(row([["Movies", STYLE.total]], gb(movies.reduce((n, m) => n + m.bytes, 0)), STYLE.total));
    for (const m of movies) body.push(movieLine(m));
  }
  if (rest.length) {
    const nShows = rest.filter((i) => "show" in i).length;
    const nMovies = rest.length - nShows;
    const parts = [];
    if (nShows) parts.push(`${nShows} show${nShows > 1 ? "s" : ""}`);
    if (nMovies) parts.push(`${nMovies} movie${nMovies > 1 ? "s" : ""}`);
    if (body.length) body.push("");
    body.push(row([[`+${parts.join(", ")}`, STYLE.plain]], gb(rest.reduce((n, i) => n + i.bytes, 0)), STYLE.total));
  }
  if (!body.length) body.push("Nothing on the shelf yet.");
  return `${head}\n\`\`\`ansi\n${body.join("\n")}\n\`\`\``;
}

export function renderDigest(lib: Library, now = new Date()): string {
  const head = header(lib.disk, now);
  const items: Item[] = [
    ...lib.shows.map((show) => ({ show, bytes: show.bytes })),
    ...lib.movies.map((movie) => ({ movie, bytes: movie.bytes })),
  ].sort((a, b) => b.bytes - a.bytes);

  // Show as many of the biggest items as fit into one Discord message.
  for (let n = items.length; n >= 0; n--) {
    const msg = compose(head, items.slice(0, n), items.slice(n));
    if (msg.length <= LIMIT) return msg;
  }
  return head;
}

// The table part of a digest message (between the ```ansi fences), used to
// decide whether anything changed since the last daily post.
export function digestTable(message: string): string | null {
  const match = message.match(/```ansi\n([\s\S]*?)\n```/);
  return match ? match[1] : null;
}
