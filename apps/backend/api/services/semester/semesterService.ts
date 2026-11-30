import axios from "axios";
import dotenv from "dotenv";

import { defaultResponse } from "../../models/generic/response.js";
import type { APIResponse } from "../../models/generic/response.js";
import { getErrors } from "../../utils/response/response.js";
import { prisma } from "../../prisma/client.js";

dotenv.config();

export default class SemesterService {
    private static async listLocalSemesters() {
        const [classes, enrolments] = await Promise.all([
            prisma.classTransaction.findMany({ distinct: ["semester_id"], select: { semester_id: true } }),
            prisma.studentListTransaction.findMany({ distinct: ["semester_id"], select: { semester_id: true } })
        ]);
        return [...new Set([...classes, ...enrolments].map(row => row.semester_id))]
            .filter(id => id.trim() !== "")
            .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
            .map(id => ({ SemesterID: id, Description: `Semester ${id}` }));
    }

    static async getAllSemesterData() : Promise<APIResponse> {
        try {
            if (!process.env.BLUEJACK_API?.trim()) {
                return { message: "successful", status: true, data: await this.listLocalSemesters() };
            }
            const res = await axios.get(
                `${process.env.BLUEJACK_API}Semester/GetSemestersWithActiveDate`
            );

            return {
                message: "successful",
                status: true,
                data: res.data,
            };
    
        } catch (error) {
            const err = getErrors(error);
            return {
                ...defaultResponse,
                errors: err,
                data: null,
            };
        }
    }

    static async getCurrentSemesterData() : Promise<APIResponse> {
        try {
            if (!process.env.BLUEJACK_API?.trim()) {
                const latest = (await this.listLocalSemesters()).at(-1);
                return {
                    message: "successful", status: true,
                    data: latest ? { SemesterId: latest.SemesterID, Description: latest.Description } : null
                };
            }
            const res = await axios.get(
                `${process.env.BLUEJACK_API}Semester/Active`
            );
                    
            return {
                message: "successful",
                status: true,
                data: res.data,
            };
    
        } catch (error) {
            const err = getErrors(error);
            return {
                ...defaultResponse,
                errors: err,
                data: null,
            };
        }
    }
}
