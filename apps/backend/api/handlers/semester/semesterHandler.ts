import type { Request, Response } from "express";
import SemesterService from "../../services/semester/semesterService.js";
import type { APIResponse } from "../../models/generic/response.js";
import { sendErrorResponse, sendSuccessResponse } from "../../utils/response/response.js";

const sendSemesterResult = (res: Response, result: APIResponse) => {
    if (result.status === true) {
        sendSuccessResponse(res, result.data);
    } else {
        sendErrorResponse(res, result.errors ? result.errors : "Fetch Failed");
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
