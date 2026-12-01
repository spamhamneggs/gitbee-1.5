import express from "express";
import SemesterHandler from "../../handlers/semester/semesterHandler.js";
import { AuthMiddleware } from "../../middlewares/authMiddleware.js";

const semesterRoutes = express.Router();

semesterRoutes.get("/all", AuthMiddleware(), SemesterHandler.listSemesters);
semesterRoutes.get("/current", AuthMiddleware(), SemesterHandler.getCurrentSemester);

export default semesterRoutes;
