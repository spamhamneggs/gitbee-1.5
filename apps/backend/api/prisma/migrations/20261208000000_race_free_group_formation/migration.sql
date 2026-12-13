/*
  Race-free group formation (AR-06, AR-15).

  1. A unique key so a student can wait in only one temporary group per class.
  2. A per-class counter row that group creation locks, so simultaneous requests in a
     class queue instead of deadlocking, and a deleted group's number is never reused.

  The group-creation race (AR-06) left students with more than one row in a class. Before
  adding the key, this migration strips leading and trailing whitespace (spaces, tabs,
  newlines) from stored student IDs, as the app's trim() does, and then deletes the
  duplicates, keeping each student's earliest row (lowest id), which is the group the student
  joined first. The key compares IDs with the column collation (utf8mb4_unicode_ci), which
  ignores case and trailing spaces but not leading spaces or other whitespace, so IDs are
  stripped first. Before Task 5.3, IDs were saved exactly as the request sent them.

  Removing a later row also takes that student out of the later group, so the group is left
  one member short.

  To review what will be removed before deploying (`group` is a reserved word):
    SELECT DISTINCT newer.*
    FROM `temporary_group` AS newer
    JOIN `temporary_group` AS older
      ON older.semester_id = newer.semester_id
     AND older.course_id = newer.course_id
     AND older.class = newer.class
     AND REGEXP_REPLACE(older.student_id, '^[[:space:]]+|[[:space:]]+$', '')
       = REGEXP_REPLACE(newer.student_id, '^[[:space:]]+|[[:space:]]+$', '')
     AND older.id < newer.id;
*/

-- Strip whitespace from every stored ID, so " AB-2", "\tAB-2" and "AB-2" count as one
-- student below and in the key. No WHERE: the collation treats "AB-2 " and "AB-2" as
-- equal, so a `student_id <> TRIM(student_id)` filter would skip trailing spaces.
UPDATE `temporary_group` SET `student_id` = REGEXP_REPLACE(`student_id`, '^[[:space:]]+|[[:space:]]+$', '');

-- Remove duplicate memberships, keeping each student's earliest row in a class.
DELETE newer
FROM `temporary_group` AS newer
JOIN `temporary_group` AS older
  ON older.semester_id = newer.semester_id
 AND older.course_id = newer.course_id
 AND older.class = newer.class
 AND older.student_id = newer.student_id
 AND older.id < newer.id;

-- CreateIndex
CREATE UNIQUE INDEX `temporary_group_student_key` ON `temporary_group`(`semester_id`, `course_id`, `class`, `student_id`);

-- CreateTable
CREATE TABLE `class_group_counter` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `semester_id` VARCHAR(100) NOT NULL,
    `course_id` VARCHAR(50) NOT NULL,
    `class` VARCHAR(20) NOT NULL,
    `last_group` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `class_group_counter_class_key`(`semester_id`, `course_id`, `class`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
