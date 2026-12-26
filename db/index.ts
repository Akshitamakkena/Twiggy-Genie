import { getDatabase } from "@netlify/database";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/netlify-db";
import { emptyState, type PersistedState } from "../server/store.ts";
import { twiggyState } from "./schema.ts";

const STATE_ID = 1;
const makeClient = () => drizzle({ client: getDatabase() });
let db: ReturnType<typeof makeClient> | undefined;

export async function transactState<T>(
  action: (state: PersistedState) => { result: T; changed: boolean },
): Promise<T> {
  db ??= makeClient();
  return db.transaction(async (tx) => {
    // Serialize updates to the shared snapshot, including its first write.
    await tx.execute(sql`select pg_advisory_xact_lock(62480, ${STATE_ID}::integer)`);
    const [row] = await tx.select().from(twiggyState).where(eq(twiggyState.id, STATE_ID));
    const state = row?.state ?? emptyState();
    const { result, changed } = action(state);
    if (changed) {
      await tx.insert(twiggyState).values({ id: STATE_ID, state })
        .onConflictDoUpdate({ target: twiggyState.id, set: { state } });
    }
    return result;
  });
}
