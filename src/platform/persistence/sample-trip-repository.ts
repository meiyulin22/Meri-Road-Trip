/** One sample trip (C1): its address on the site, the trip it shows, and its place in the list. */
export type SampleTrip = { readonly slug: string; readonly tripId: string; readonly position: number };

export interface SampleTripRepository {
  /** Every sample, in list order. */
  list(): Promise<SampleTrip[]>;
  findBySlug(slug: string): Promise<SampleTrip | null>;
  /** Names a trip as a sample, or moves an existing sample's trip or place. */
  save(sample: SampleTrip): Promise<void>;
}

/** An address is lowercase letters, digits and dashes, as in /samples/yunnan-three-cities. */
export const sampleSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
