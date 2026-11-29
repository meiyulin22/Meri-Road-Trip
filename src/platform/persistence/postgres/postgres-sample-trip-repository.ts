import { asc, eq } from "drizzle-orm";

import { sampleTrips } from "@/platform/persistence/database/schema/sample-trips";
import type { SampleTrip, SampleTripRepository } from "@/platform/persistence/sample-trip-repository";

type SampleTripDatabase = typeof import("@/platform/persistence/database/db").db;

export class PostgresSampleTripRepository implements SampleTripRepository {
  constructor(private readonly database: SampleTripDatabase) {}

  async list(): Promise<SampleTrip[]> {
    const rows = await this.database.select().from(sampleTrips).orderBy(asc(sampleTrips.position), asc(sampleTrips.slug));
    return rows.map(({ slug, tripId, position }) => ({ slug, tripId, position }));
  }

  async findBySlug(slug: string): Promise<SampleTrip | null> {
    const [row] = await this.database.select().from(sampleTrips).where(eq(sampleTrips.slug, slug)).limit(1);
    return row ? { slug: row.slug, tripId: row.tripId, position: row.position } : null;
  }

  async save(sample: SampleTrip): Promise<void> {
    await this.database.insert(sampleTrips).values(sample)
      .onConflictDoUpdate({ target: sampleTrips.slug, set: { tripId: sample.tripId, position: sample.position } });
  }
}
