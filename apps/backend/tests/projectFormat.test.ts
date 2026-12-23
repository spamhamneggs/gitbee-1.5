import assert from "node:assert/strict";
import { after, it } from "node:test";

process.env.DATABASE_URL ??= "mysql://test:test@127.0.0.1:3306/test";
const { prisma } = await import("../api/prisma/client.js");
const { formatProjects } = await import("../api/services/project/projectService.js");

after(async () => prisma.$disconnect());

it("keeps the gallery ids, so pages can tell identical images apart", async () => {
  const image = "data:image/png;base64,AAAA";
  const [project] = await formatProjects([{
    id: 17,
    projectGroups: [{ id: 1, project_id: 17, student_id: "2702000001" }],
    galleries: [{ id: 5, project_id: 17, image }, { id: 6, project_id: 17, image }],
    projectTechnologies: [],
  }]);

  assert.deepEqual(project?.galleries, [{ id: 5, image }, { id: 6, image }]);
  assert.deepEqual(project?.projectGroups, [{ student_id: "2702000001" }]);
});
