// Prints the digest to the terminal (ANSI colors show there too).
// Run from the VM with the URLs pointed at goldenland, see README.
import { buildDigest } from "./shelf.js";

console.log(await buildDigest());
