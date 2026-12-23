import { categories } from "./seeds/category.js";
import { majors } from "./seeds/major.js";
import { projects } from "./seeds/project.js";
import { statuses } from "./seeds/status.js";
import { technologies } from "./seeds/technology.js";
import { prisma } from "./client.js";
import { users } from "./seeds/user.js";
import { deadlines } from "./seeds/deadline.js";
import { roles } from "./seeds/role.js";
import { students } from "./seeds/student.js";
import { dummyCountsFromEnv, seedDummyUsers } from "./dummy/seedDummyUsers.js";

const studentNamesById = Object.fromEntries(
    students.map(({ student_id, student_name }) => [student_id, student_name])
);

async function main() {
    // Optional extra users, e.g. SEED_DUMMY_STUDENTS=200 SEED_DUMMY_STAFF=40.
    // Read before anything is deleted, so a bad value fails without touching the database.
    const dummyCounts = dummyCountsFromEnv();

    // Projects first: project_detail restricts deleting the status/category/major it points at
    await prisma.project.deleteMany({});
    await prisma.projectDetail.deleteMany({});
    await prisma.projectGroup.deleteMany({});
    await prisma.projectTechnology.deleteMany({});
    await prisma.gallery.deleteMany({});
    await prisma.status.deleteMany({});
    await prisma.category.deleteMany({});
    await prisma.technology.deleteMany({});
    await prisma.major.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.deadline.deleteMany({});
    await prisma.role.deleteMany({});
    await prisma.class.deleteMany({});
    await prisma.hoPMajor.deleteMany({});
    await prisma.studentListTransaction.deleteMany({});
    await prisma.classTransaction.deleteMany({});

    await prisma.$executeRaw`ALTER TABLE status AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE category AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE technology AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE major AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE project AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE project_detail AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE project_group AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE project_technology AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE gallery AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE user AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE deadline AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE role AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE class AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE hop_major AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE student_list_transaction AUTO_INCREMENT = 1`;
    await prisma.$executeRaw`ALTER TABLE class_transaction AUTO_INCREMENT = 1`;

    // Seed statuses
    await prisma.status.createMany({
        data: statuses
    });
    console.log('Status data seeded successfully.');

    // Seed categories
    await prisma.category.createMany({
        data: categories
    });
    console.log('Category data seeded successfully.');

    // Seed technologies
    await prisma.technology.createMany({
        data: technologies
    });
    console.log('Technology data seeded successfully.');

    // Seed majors
    await prisma.major.createMany({
        data: majors
    });
    console.log('Major data seeded successfully.');

    // Seed users
    await prisma.user.createMany({
        data: users
    });
    console.log('User data seeded successfully.');

    await prisma.hoPMajor.createMany({
        data: {
            user_id: 4,
            major_id: 6
        }
    });

    // Seed roles
    await prisma.role.createMany({
        data: roles
    });
    console.log('Role data seeded successfully.');

    // Seed deadline
    await prisma.deadline.createMany({
        data: deadlines
    });
    console.log('Deadline data seeded successfully.');

    // Seed student
    await prisma.studentListTransaction.createMany({
        data: students
    });
    console.log('Student data seeded successfully.');

    //seed projects
    for (const params of projects) {
        const newProject = await prisma.project.create({
            data: {
              lecturer_id: params.lecturer_id,
              student_leader_id: params.student_leader_id,
              is_disable: 0
            },
        });

        await prisma.projectDetail.create({
            data: {
              project_id: newProject.id,
              title: params.title,
              semester_id: params.semester_id,
              course_id: params.course_id,
              class: params.class,
              github_link: params.github_link,
              project_link: params.project_link,
              documentation: params.documentation,
              thumbnail: params.thumbnail,
              description: params.description,
              status_id: params.status_id,
              category_id: params.category_id,
              major_id: params.major_id,
              group: params.group
            },
        });

        const newGallery = params.gallery.map(image => ({
            project_id: newProject.id,
            image
        }));
        await prisma.gallery.createMany({
            data: newGallery
        });

        const newProjectTechnology = params.technology_ids.map(technology_id => ({
            project_id: newProject.id,
            technology_id
        }));
        await prisma.projectTechnology.createMany({
            data: newProjectTechnology
        });

        const groupMembers = params.group_members || [];
        if (!groupMembers.includes(params.student_leader_id)) {
            groupMembers.push(params.student_leader_id);
        }

        if (groupMembers.length > 0) {
            const newProjectGroup = groupMembers.map((student_id) => ({
                project_id: newProject.id,
                student_id,
                student_name: studentNamesById[student_id] ?? student_id,
                // The local roster has no Binusian IDs; don't put the NIM in this field.
                student_binusian_id: ""
            }));
        
            await prisma.projectGroup.createMany({
                data: newProjectGroup
            });
        }

        if(params.status_id == 2 || params.status_id == 3 || params.status_id == 4) {
            let gradeValue;
            if (params.status_id === 2) {
                gradeValue = Math.floor(Math.random() * 3) + 1;
            } else {
                gradeValue = Math.floor(Math.random() * 2) + 4;
            }

            await prisma.assessment.create({
                data: {
                    project_id: newProject.id,
                    grade: gradeValue,
                    reason: "Bagus",
                    created_at: new Date(),
                },
            });

            // One row per class (class_finalization_key), however many of its projects are graded.
            const classRef = {
                semester_id: params.semester_id,
                course_id: params.course_id,
                class: params.class,
            };
            await prisma.class.upsert({
                where: { class_finalization_key: classRef },
                create: {
                    ...classRef,
                    lecturer_id: params.lecturer_id,
                    finalized_at: new Date()
                },
                update: {}
            })
        }
        
        if(params.status_id == 3 || params.status_id == 4) {           
            await prisma.reviewedProject.create({
                data: {
                    project_id: newProject.id,
                    is_recommended: 1,
                    feedback: "Feedback Bagus banget",
                    created_at: new Date()
                }
            });
        }
        
        if(params.status_id == 4) {
            await prisma.outstandingProject.create({
                data: {
                    project_id: newProject.id,
                    is_outstanding: 1,
                    feedback: "Feedback Bagus banget",
                    created_at: new Date()
                }
            });
        }
    }
    console.log('Project data seeded successfully.');

    if (dummyCounts.students > 0 || dummyCounts.staff > 0) {
        await seedDummyUsers(dummyCounts);
    }
}

main().catch(e => {
        console.log(e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });