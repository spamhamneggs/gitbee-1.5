/** One page of a list, as the backend's paged list routes answer it. */
export interface ListPage<Item = any> {
  items: Item[];
  /** Everything that matches, on all pages. */
  total: number;
  page: number;
  pageSize: number;
}

/** The number of a list's last page. An empty list has one page too. */
export const lastPageOf = ({ total, pageSize }: ListPage) =>
  Math.max(1, Math.ceil(total / pageSize));

/** The number in front of a row. It keeps counting on later pages. */
export const rowNumberOf = ({ page, pageSize }: ListPage, index: number) =>
  (page - 1) * pageSize + index + 1;
