export interface SourceGroup {
  sources: string[];
  total: number;
}

/**
 * Greedy bin-packing: distribute sources into N balanced groups.
 * Sort by count descending, assign each to the smallest group.
 */
export function partitionSources(
  sources: { source: string; count: number }[],
  numGroups: number,
): SourceGroup[] {
  const groups: SourceGroup[] = Array.from({ length: numGroups }, () => ({
    sources: [],
    total: 0,
  }));

  const sorted = [...sources].sort((a, b) => b.count - a.count);

  for (const { source, count } of sorted) {
    const smallest = groups.reduce((min, g) => (g.total < min.total ? g : min), groups[0]);
    smallest.sources.push(source);
    smallest.total += count;
  }

  return groups;
}
