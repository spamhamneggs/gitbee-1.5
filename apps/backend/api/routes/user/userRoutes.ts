import express from "express";
import UserHandler from "../../handlers/user/userHandler.js";
import { AuthMiddleware } from "../../middlewares/authMiddleware.js";
import { RoleMiddleware } from "../../middlewares/roleMiddleware.js";
import { currentAdminMiddleware } from "../../middlewares/currentAdminMiddleware.js";
import { uploadCsv } from "../../middlewares/uploadMiddleware.js";
import { trustedOriginMiddleware } from "../../middlewares/trustedOriginMiddleware.js";
import dataToolsRoutes from "./admin/dataToolsRoutes.js";

const userRoutes = express.Router();
const adminAuth = [currentAdminMiddleware];
// The upload routes take a multipart body, which an HTML form can send. A page
// on another subdomain of the same site gets the admin's SameSite=Lax cookie
// sent with its form posts, so they refuse other origins before reading the
// file (docs/auth-session.md). The other routes read only JSON.
const uploadOrigin = trustedOriginMiddleware;
if (process.env.DEMO_TOOLS === "true") {
    userRoutes.use("/admin/data-tools", dataToolsRoutes);
}

// Staff accounts
userRoutes.get("/admin/get-user", ...adminAuth, UserHandler.listUsers);
userRoutes.post("/admin/insert-user", ...adminAuth, UserHandler.createUser);
userRoutes.post("/admin/set-password", ...adminAuth, UserHandler.setPassword);
userRoutes.patch("/admin/update-role", ...adminAuth, UserHandler.updateRole);

// User imports
userRoutes.post("/admin/upload-student-csv", uploadOrigin, AuthMiddleware(), RoleMiddleware("Admin"), uploadCsv, UserHandler.importStudentsCsv);
userRoutes.post("/admin/upload-staff-csv", uploadOrigin, AuthMiddleware(), RoleMiddleware("Admin"), uploadCsv, UserHandler.importStaffCsv);
// Read back the accounts the CSV imports create (paged; ?search=&page=&pageSize=)
userRoutes.get("/admin/get-student-accounts", ...adminAuth, UserHandler.listStudentAccounts);
userRoutes.get("/admin/get-staff-accounts", ...adminAuth, UserHandler.listStaffAccounts);
userRoutes.get("/admin/user-import-batches", ...adminAuth, UserHandler.listUserImportBatches);
userRoutes.delete("/admin/users", ...adminAuth, UserHandler.deleteImportedUsers);

// Class transactions (which lecturer teaches which class)
userRoutes.get("/admin/get-transaction", ...adminAuth, UserHandler.listClassTransactions);
userRoutes.get("/admin/class-transaction-scopes", ...adminAuth, UserHandler.listClassTransactionScopes);
userRoutes.post("/admin/upload-transaction-csv", uploadOrigin, ...adminAuth, uploadCsv, UserHandler.importClassTransactionsCsv);
userRoutes.delete("/admin/class-transactions", ...adminAuth, UserHandler.deleteClassTransactions);

// Student enrolments (class rosters). These rows drive My Courses and project
// group eligibility, so all routes require an admin and removal is scoped
// to a semester or import batch with server-side count confirmation.
userRoutes.get("/admin/get-student", ...adminAuth, UserHandler.listStudentEnrolments);
userRoutes.get("/admin/student-enrolment-scopes", ...adminAuth, UserHandler.listStudentEnrolmentScopes);
userRoutes.post("/admin/upload-student-roster-csv", uploadOrigin, ...adminAuth, uploadCsv, UserHandler.importStudentEnrolmentsCsv);
userRoutes.delete("/admin/student-enrolments", ...adminAuth, UserHandler.deleteStudentEnrolments);

export default userRoutes;
