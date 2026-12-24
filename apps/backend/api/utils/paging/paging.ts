import { z } from "zod";

/** Which rows of a list to read. Pages count from 1. */
export interface PageRequest {
    page: number;
    pageSize: number;
}

// The furthest a list can be paged: (page - 1) × pageSize, the rows skipped,
// is at most 2^32 - 1. Prisma's query compiler wraps a larger skip round to the
// first rows, so a page past this gets a 400 whatever the query looks like.
export const MAX_LIST_OFFSET = 4_294_967_295;

/**
 * The `page` and `pageSize` query parameters of a list, to combine with its own:
 * `z.object({ search }).and(pageQuery({ size: 20, max: 50 }))`. Asking for more
 * than `max` rows is an error. A shorter page than requested would look like the
 * end of the list.
 */
export const pageQuery = ({ size, max }: { size: number; max: number }) => z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(max).default(size),
    })
    .refine(({ page, pageSize }) => (page - 1) * pageSize <= MAX_LIST_OFFSET, {
        error: `too high: (page - 1) × pageSize must be at most ${MAX_LIST_OFFSET}`,
        path: ["page"],
    });

/**
 * The page's rows, for a Prisma query: `findMany({ where, orderBy, ...rowsOf(params) })`.
 * End `orderBy` with a unique column. Rows that sort as equal can come back in a
 * different order each time, so one could be on two pages and another on none.
 */
export const rowsOf = ({ page, pageSize }: PageRequest) => ({
    skip: (page - 1) * pageSize,
    take: pageSize,
});
