/**
 * project_detail.status_id values: the ids of the rows prisma/seeds/status.ts
 * inserts, in this order. Each workflow step moves a project one state forward,
 * with an UPDATE that only matches a project still in the expected state.
 *
 * That UPDATE must name the project_detail row by its id, not by project_id.
 * project_id and status_id each have an index, and given both, MariaDB often
 * merges the two, which also locks other projects in the same state. Requests
 * for different projects then deadlock. MySQL 8.0 can merge them too, but
 * didn't deadlock in the same tests.
 */
export const ProjectStatus = {
    Submitted: 1,
    Graded: 2,
    Reviewed: 3,
    Finalized: 4,
} as const;

/** Graded projects with at least this grade wait for SCC review; lower grades stay Graded. */
export const SCC_REVIEW_MIN_GRADE = 4;
