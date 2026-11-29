import { integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { trips } from "./trips";

/**
 * The sample trips on the home page (C1): real plans Meri made, shown read-only to every visitor at
 * /samples/[slug]. The trip, its runs and its plan version are ordinary rows; this table only names
 * which trips are samples, under which address, and in what order.
 */
export const sampleTrips = pgTable("sample_trips", {
  slug: text("slug").primaryKey(),
  tripId: uuid("trip_id")
    .notNull()
    .unique()
    .references(() => trips.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  createdAt: timestamp("created_at", { mode: "string", withTimezone: true }).notNull().defaultNow(),
});
