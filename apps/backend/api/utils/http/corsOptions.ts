import type { CorsOptions } from "cors";

/**
 * CORS for the frontend at WEB_URL, with credentials, for the methods the API
 * routes use. A function, because api/index.ts loads .env after its imports
 * run. Typed, so a misspelled option fails to compile: this used to say
 * `method`, which cors ignored, allowing its default methods instead.
 */
export const corsOptions = (): CorsOptions => ({
    origin: process.env.WEB_URL,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    credentials: true,
    optionsSuccessStatus: 200,
});
