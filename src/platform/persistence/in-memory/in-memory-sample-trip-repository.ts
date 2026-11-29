import type { SampleTrip, SampleTripRepository } from "@/platform/persistence/sample-trip-repository";

export class InMemorySampleTripRepository implements SampleTripRepository {
  readonly samples = new Map<string, SampleTrip>();

  async list(): Promise<SampleTrip[]> {
    return [...this.samples.values()].sort((left, right) => left.position - right.position || left.slug.localeCompare(right.slug));
  }

  async findBySlug(slug: string): Promise<SampleTrip | null> {
    return this.samples.get(slug) ?? null;
  }

  async save(sample: SampleTrip): Promise<void> {
    this.samples.set(sample.slug, sample);
  }
}
