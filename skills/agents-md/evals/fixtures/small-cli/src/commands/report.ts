import { Decimal } from "decimal.js";
import { loadEntries } from "../store.js";

export function report(opts: { month?: string }) {
  const entries = loadEntries();
  const total = entries.reduce((sum, e) => sum.plus(e.amount), new Decimal(0));
  console.log(`Total: ${total.toFixed(2)}`);
  for (const e of entries) {
    console.log(`  ${e.category.padEnd(12)} ${e.amount.toFixed(2)}  ${e.description}`);
  }
}
