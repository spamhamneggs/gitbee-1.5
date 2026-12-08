/*
  Adds a unique key so a student can wait in only one temporary group per class (AR-06, AR-15).

  The group-creation race (AR-06) left students with more than one row in a class. This
  migration deletes those duplicates first: it keeps each student's earliest row (lowest id),
  which is the group the student joined first, and removes the later ones. Comparisons use the
  column collation (utf8mb4_unicode_ci), the same rule the unique key applies, so "AB-1" and
  "ab-1 " count as one student.

  To review what will be removed before deploying (`group` is a reserved word):
    SELECT newer.*
    FROM `temporary_group` AS newer
    JOIN `temporary_group` AS older
      ON older.semester_id = newer.semester_id
     AND older.course_id = newer.course_id
     AND older.class = newer.class
     AND older.student_id = newer.student_id
     AND older.id < newer.id;
*/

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
