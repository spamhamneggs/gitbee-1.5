import { lastPageOf, type ListPage } from "@/lib/listPage";

interface PageControlsProps {
  /** The page on screen, or undefined while nothing is loaded. */
  list: ListPage | undefined;
  /** What the list holds, for example "projects". */
  items: string;
  onPage: (page: number) => void;
}

const buttonStyle =
  "text-primary-binus rounded-sm enabled:hover:underline disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus";

/** The page buttons under a list. A list with a single page doesn't need them. */
function PageControls({ list, items, onPage }: PageControlsProps) {
  const lastPage = list ? lastPageOf(list) : 1;
  if (!list || lastPage === 1) return null;
  const { page, total } = list;

  return (
    <nav
      aria-label={`Pages of ${items}`}
      className="flex justify-between items-center gap-4 px-5 py-4"
    >
      <button
        type="button"
        className={buttonStyle}
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        Previous {items} page
      </button>
      <span role="status" className="text-center">
        {total} {items} · Page {page} of {lastPage}
      </span>
      <button
        type="button"
        className={buttonStyle}
        disabled={page >= lastPage}
        onClick={() => onPage(page + 1)}
      >
        Next {items} page
      </button>
    </nav>
  );
}

export default PageControls;
