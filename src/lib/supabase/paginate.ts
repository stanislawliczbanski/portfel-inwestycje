export interface PageQueryResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * Fetches all matching rows across PostgREST 1,000-row pagination boundaries.
 * Callers must include a deterministic `.order(...)` (e.g. secondary `.order('id')`)
 * so pages cannot drift or skip rows.
 */
export async function fetchAllPages<T>(
  buildPageQuery: (from: number, to: number) => PromiseLike<PageQueryResult<T>>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildPageQuery(from, from + pageSize - 1);
    if (error) {
      throw new Error(error.message);
    }
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
  }
  return all;
}
