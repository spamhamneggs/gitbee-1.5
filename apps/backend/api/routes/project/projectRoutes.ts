import express from "express";
import ProjectHandler from "../../handlers/project/projectHandler.js";
import { AuthMiddleware } from "../../middlewares/authMiddleware.js";
import { RoleMiddleware } from "../../middlewares/roleMiddleware.js";

const projectRoutes = express.Router();

// Explore (public)
projectRoutes.get("/all", ProjectHandler.listExploreProjects);
projectRoutes.get("/detail", ProjectHandler.getProject);
projectRoutes.get("/admin/detail", AuthMiddleware(), RoleMiddleware("Admin"), ProjectHandler.getAdminProject);

// Student
projectRoutes.post("/insert", AuthMiddleware(), RoleMiddleware("Student"), ProjectHandler.submitProject);
projectRoutes.get("/student/history", AuthMiddleware(), RoleMiddleware("Student"), ProjectHandler.listStudentClassProjects);
projectRoutes.get("/student/all", AuthMiddleware(), RoleMiddleware("Student"), ProjectHandler.listStudentProjects);

// Lecturer
projectRoutes.get("/lecturer/class", AuthMiddleware(), RoleMiddleware("Lecturer"), ProjectHandler.listLecturerClassProjects);
projectRoutes.get("/lecturer/all-reviewed", AuthMiddleware(), RoleMiddleware("Lecturer"), ProjectHandler.listLecturerGradedProjects);

// SCC, Head of Program and Admin dashboards
projectRoutes.get("/scc/dashboard", AuthMiddleware(), RoleMiddleware("SCC"), ProjectHandler.getSccDashboard);
projectRoutes.get("/hop/dashboard", AuthMiddleware(), RoleMiddleware("HoP"), ProjectHandler.getHopDashboard);
projectRoutes.get("/hop/majors", AuthMiddleware(), RoleMiddleware("HoP"), ProjectHandler.getHopMajors);
projectRoutes.get("/admin/dashboard", AuthMiddleware(), RoleMiddleware("Admin"), ProjectHandler.getAdminDashboard);
projectRoutes.patch("/admin/disable-toggle", AuthMiddleware(), RoleMiddleware("Admin"), ProjectHandler.toggleProjectDisabled);

export default projectRoutes;
