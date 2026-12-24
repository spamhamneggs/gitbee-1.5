/*
  An index for the reviewers' dashboards (Task 7.6, AR-15).

  The SCC and HoP dashboards look up a semester's projects of one major by status.
  Without this index the database goes through the foreign key indexes on major and
  status, which hold the projects of every semester.

  AR-15 also asks for indexes on (semester, course, class) on project_detail and
  temporary_group. Since then both tables got a unique key that starts with these
  three columns, project_detail_group_key and temporary_group_student_key, and a
  lookup by class uses it like an index of its own. A second one would only make
  writes slower.
*/
-- CreateIndex
CREATE INDEX `project_detail_semester_id_major_id_status_id_idx` ON `project_detail`(`semester_id`, `major_id`, `status_id`);
