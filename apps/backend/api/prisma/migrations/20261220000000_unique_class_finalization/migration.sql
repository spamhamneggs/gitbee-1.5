/*
  One finalization row per class (Task 7.2, AR-08, AR-15).

  Grading a class always inserted a `class` row, so grading it in two requests
  left two rows. Grading now upserts the row, and this unique key makes a second
  row impossible.

  Before adding the key, this migration deletes the duplicates, keeping each
  class's earliest row (lowest id), which holds the first finalization. Nothing
  reads a class row except to check that one exists, so no data is lost. The DELETE
  compares with the column collation (utf8mb4_unicode_ci), the same as the key, so
  it removes every row the key would reject.

  To review what will be removed before deploying:
    SELECT DISTINCT newer.*
    FROM `class` AS newer
    JOIN `class` AS older
      ON older.semester_id = newer.semester_id
     AND older.course_id = newer.course_id
     AND older.class = newer.class
     AND older.id < newer.id;
*/
DELETE newer
FROM `class` AS newer
JOIN `class` AS older
  ON older.semester_id = newer.semester_id
 AND older.course_id = newer.course_id
 AND older.class = newer.class
 AND older.id < newer.id;

-- CreateIndex
CREATE UNIQUE INDEX `class_finalization_key` ON `class`(`semester_id`, `course_id`, `class`);
