import { Prisma } from "../../prisma/generated/prisma/client.js";
import { ServiceError } from "../response/response.js";

// Attempts at a transaction before giving up with 409.
const MAX_ATTEMPTS = 5;

/**
 * Runs `transaction`, and runs it again if the database rolled it back to
 * break a deadlock with another request (P2034). The rollback undoes all of it,
 * so the next attempt starts clean and sees what the other request saved.
 */
export async function retryOnDeadlock<T>(transaction: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await transaction();
        } catch (error) {
            const deadlocked = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
            if (!deadlocked) throw error;
            if (attempt >= MAX_ATTEMPTS) {
                throw new ServiceError("Another request was saving at the same time. Please try again.", 409);
            }
        }
    }
}
