import { integer, jsonb, pgTable } from "drizzle-orm/pg-core";
import type { PersistedState } from "../server/store.ts";

export const twiggyState = pgTable("twiggy_state", {
  id: integer("id").primaryKey(),
  state: jsonb("state").$type<PersistedState>().notNull(),
});
