ALTER TABLE `user`
ADD COLUMN `import_batch_id` VARCHAR(64) NULL,
ADD INDEX `user_import_batch_id_idx` (`import_batch_id`);

ALTER TABLE `class_transaction`
ADD COLUMN `import_batch_id` VARCHAR(64) NULL,
ADD INDEX `class_transaction_import_batch_id_idx` (`import_batch_id`);

ALTER TABLE `student_list_transaction`
ADD COLUMN `import_batch_id` VARCHAR(64) NULL,
ADD INDEX `student_list_transaction_import_batch_id_idx` (`import_batch_id`);
