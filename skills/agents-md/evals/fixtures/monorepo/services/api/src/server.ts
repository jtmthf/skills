import Fastify from "fastify";
import { db } from "./db.js";
import { orders } from "./schema.js";

// DATABASE_URL must be set. Run `pnpm --filter @shipyard/api migrate` after
// changing src/schema.ts — migrations are NOT applied automatically on boot.
const app = Fastify();

app.get("/v1/orders", async () => {
  return db.select().from(orders);
});

app.listen({ port: Number(process.env.PORT ?? 3001) });
