// Regenerates src/categories.generated.ts from config/categories.txt.
// Run via `pnpm gen`. Must run before the first build on a fresh checkout.
import { readFileSync, writeFileSync } from "node:fs";

const lines = readFileSync("config/categories.txt", "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean);

const out = `export const CATEGORIES = ${JSON.stringify(lines)};\n`;
writeFileSync("src/categories.generated.ts", out);
console.log(`Wrote ${lines.length} categories.`);
