import type { prisma as appPrisma } from "../api/prisma/client.js";
import { ProjectStatus } from "../api/services/project/projectStatus.js";

type Client = typeof appPrisma;

/**
 * Inserts the workflow's status rows (prisma/seeds/status.ts), which the
 * services refer to by id. Test databases are migrated but not seeded. The rows
 * stay afterwards, like seeded reference data, because test files run in
 * parallel and another file's projects may point at them.
 */
export const ensureProjectStatuses = (prisma: Client) => prisma.status.createMany({
  data: Object.entries(ProjectStatus).map(([name, id]) => ({ id, name })),
  skipDuplicates: true,
});

/**
 * Deletes a test file's projects, with their details, grades, reviews and
 * decisions by cascade, one primary key per statement. Any statement that scans
 * the project table locks every row it passes, including projects another test
 * file is creating at the same time, and so can deadlock with it. That covers a
 * deleteMany on an unindexed column such as lecturer_id, and even `id IN (...)`:
 * on a table as small as a test database's, MariaDB may scan instead of looking
 * up each id.
 */
export const deleteProjectsInSemester = async (prisma: Client, semesterId: string) => {
  const details = await prisma.projectDetail.findMany({
    where: { semester_id: semesterId },
    select: { project_id: true },
  });
  for (const { project_id } of details) {
    await prisma.project.deleteMany({ where: { id: project_id } });
  }
};
