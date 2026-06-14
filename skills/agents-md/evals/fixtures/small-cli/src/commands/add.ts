import { Decimal } from "decimal.js";
import { CATEGORIES } from "../categories.generated.js";
import { appendEntry } from "../store.js";

// Money is ALWAYS a Decimal internally — never a JS number. Parsing floats
// for currency causes rounding drift that fails the report reconciliation test.
export function addEntry(
  description: string,
  amount: string,
  opts: { category?: string },
) {
  const value = new Decimal(amount);
  const category = opts.category ?? "uncategorized";
  if (opts.category && !CATEGORIES.includes(opts.category)) {
    throw new Error(`Unknown category: ${opts.category}`);
  }
  appendEntry({ description, amount: value, category });
}
