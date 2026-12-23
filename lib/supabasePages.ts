// ============================================================
// Reading every row of a filtered select, a page at a time. PostgREST caps
// a response at 1,000 rows, so a bigger table comes back in ranges. Works
// with either client (browser anon or server service role): the caller
// builds the query for one range.
// ============================================================

export const PAGE_ROWS = 1000;

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/** Pages one after another until a short page (the query should order by a unique key so ranges don't shift). */
export async function selectAll<T>(page: (from: number, to: number) => PageResult<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE_ROWS) return out;
  }
}

/**
 * selectAll for a caller that reads `{ data, error }` the way one select answers it: a failed page comes back
 * as that page's error with no data (never a throw, never half a list). Order by a unique key here too.
 */
export async function selectAllSettled<T, E extends { message: string }>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: E | null }>
): Promise<{ data: T[] | null; error: E | null }> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1);
    if (error) return { data: null, error };
    out.push(...(data ?? []));
    if (!data || data.length < PAGE_ROWS) return { data: out, error: null };
  }
}

/**
 * The same with `parallel` pages in flight at once, from a row count (a head count query). The query must
 * order by a unique key, or rows can repeat or go missing between ranges.
 */
export async function selectAllParallel<T>(
  count: () => PromiseLike<{ count: number | null; error: { message: string } | null }>,
  page: (from: number, to: number) => PageResult<T>,
  parallel = 4
): Promise<T[]> {
  const head = await count();
  if (head.error) throw new Error(head.error.message);
  const total = head.count ?? 0;
  const starts: number[] = [];
  for (let from = 0; from < total; from += PAGE_ROWS) starts.push(from);
  const pages: T[][] = new Array(starts.length);
  for (let i = 0; i < starts.length; i += parallel) {
    const batch = starts.slice(i, i + parallel);
    const results = await Promise.all(batch.map((from) => page(from, from + PAGE_ROWS - 1)));
    results.forEach((r, j) => {
      if (r.error) throw new Error(r.error.message);
      pages[i + j] = r.data ?? [];
    });
  }
  return pages.flat();
}
