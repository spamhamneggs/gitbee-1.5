import type { Request, Response } from "express";
import SemesterService, { type SemesterResult } from "../../services/semester/semesterService.js";
import { sendErrorResponse, sendSuccessResponse } from "../../utils/response/response.js";

const sendSemesterResult = (res: Response, result: SemesterResult) => {
    if (result.status === true && result.usable) {
        sendSuccessResponse(res, result.data);
    } else {
        sendErrorResponse(res, result.errors ?? (result.status ? "Invalid semester data received. Please try again." : "Fetch Failed"));
    }
};

export default class SemesterHandler {
    static async listSemesters(_req: Request, res: Response) {
        sendSemesterResult(res, await SemesterService.getAllSemesterData());
    }

    static async getCurrentSemester(_req: Request, res: Response) {
        sendSemesterResult(res, await SemesterService.getCurrentSemesterData());
    }
}
