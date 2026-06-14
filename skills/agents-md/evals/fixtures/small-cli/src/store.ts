import { Decimal } from "decimal.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const STORE_PATH = process.env.LEDGER_FILE ?? "./ledger.json";

export interface Entry {
  description: string;
  amount: Decimal;
  category: string;
}

export function appendEntry(entry: Entry) {
  const entries = existsSync(STORE_PATH)
    ? JSON.parse(readFileSync(STORE_PATH, "utf8"))
    : [];
  entries.push({ ...entry, amount: entry.amount.toString() });
  writeFileSync(STORE_PATH, JSON.stringify(entries, null, 2));
}

export function loadEntries(): Entry[] {
  if (!existsSync(STORE_PATH)) return [];
  return JSON.parse(readFileSync(STORE_PATH, "utf8")).map((e: any) => ({
    ...e,
    amount: new Decimal(e.amount),
  }));
}
