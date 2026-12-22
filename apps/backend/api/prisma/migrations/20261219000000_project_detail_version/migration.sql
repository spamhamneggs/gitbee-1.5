/*
  A version number on each project, so a grade can't land on content the lecturer
  hasn't seen (Task 7.1).

  Every resubmission adds 1 in the same UPDATE that checks the project is still
  Submitted. The lecturer's page sends the version it loaded with each grade, and
  grading moves a project to Graded only if its version still matches, so a
  project resubmitted after the page loaded fails the whole batch with a 409.
  Existing projects start at 1.
*/
ALTER TABLE `project_detail` ADD COLUMN `version` INTEGER NOT NULL DEFAULT 1;
