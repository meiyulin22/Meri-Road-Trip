import { db } from "@/platform/persistence/database/db";
import { PostgresSampleTripRepository } from "@/platform/persistence/postgres/postgres-sample-trip-repository";

export const sampleTripRepository = new PostgresSampleTripRepository(db);
