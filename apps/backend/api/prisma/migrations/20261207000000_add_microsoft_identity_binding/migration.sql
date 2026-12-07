ALTER TABLE `user`
ADD COLUMN `microsoft_tenant_id` VARCHAR(36) NULL,
ADD COLUMN `microsoft_subject` VARCHAR(255) NULL,
ADD UNIQUE INDEX `user_microsoft_tenant_id_microsoft_subject_key`
    (`microsoft_tenant_id`, `microsoft_subject`);
