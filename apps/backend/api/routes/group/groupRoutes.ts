import express from "express";
import GroupHandler from "../../handlers/group/groupHandler.js";
import { AuthMiddleware } from "../../middlewares/authMiddleware.js";
import { RoleMiddleware } from "../../middlewares/roleMiddleware.js";

const groupRoutes = express.Router();

groupRoutes.post("/student/insert", AuthMiddleware(), RoleMiddleware("Student"), GroupHandler.createGroup);
groupRoutes.get("/student/current", AuthMiddleware(), RoleMiddleware("Student"), GroupHandler.getStudentGroup);
groupRoutes.patch("/lecturer/remove", AuthMiddleware(), RoleMiddleware(["Student", "Lecturer"]), GroupHandler.deleteGroup);

export default groupRoutes;
