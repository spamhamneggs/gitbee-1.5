import express from "express";
import ClassHandler from "../../handlers/class/classHandler.js";
import { AuthMiddleware } from "../../middlewares/authMiddleware.js";
import { RoleMiddleware } from "../../middlewares/roleMiddleware.js";

const classRoutes = express.Router();

classRoutes.get("/lecturer/transaction", AuthMiddleware(), RoleMiddleware("Lecturer"), ClassHandler.listLecturerClasses);
classRoutes.get("/lecturer/list-course", AuthMiddleware(), RoleMiddleware("Lecturer"), ClassHandler.listLecturerCourses);
classRoutes.get("/student/transaction", AuthMiddleware(), RoleMiddleware("Student"), ClassHandler.listStudentClasses);
classRoutes.get("/student/list", AuthMiddleware(), RoleMiddleware("Student"), ClassHandler.listClassStudents);

export default classRoutes;
