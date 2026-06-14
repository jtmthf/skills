import { pgTable, text, timestamp, numeric } from "drizzle-orm/pg-core";

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  placedAt: timestamp("placed_at").notNull(),
  total: numeric("total").notNull(),
});
