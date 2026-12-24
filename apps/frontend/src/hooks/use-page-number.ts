import { useCallback, useState } from "react";

/**
 * The page number of a list. Other filters show another list, which starts at page 1
 * right away: it's never asked for the page that the earlier list was on.
 *
 * `attempt` changes with each setPage. An effect that depends on it also runs when the number
 * stays the same, as when someone clicks again after a page couldn't be loaded.
 */
export function usePageNumber(filters: readonly unknown[]) {
  const key = JSON.stringify(filters);
  const [current, setCurrent] = useState({ key, page: 1, attempt: 0 });
  const page = current.key === key ? current.page : 1;
  // Forget the earlier list's page, so that going back to that list starts at page 1 too.
  if (current.key !== key) setCurrent({ ...current, key, page });
  const setPage = useCallback(
    (next: number) => setCurrent(({ attempt }) => ({ key, page: next, attempt: attempt + 1 })),
    [key]
  );
  return [page, setPage, current.attempt] as const;
}
