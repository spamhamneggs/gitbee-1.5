import express from "express";
import dotenv from "dotenv";
import routes from "./routes/Routes.js";
import cors from "cors";
import cookieParser from "cookie-parser";
import qs from "qs";
import { DEV_BYPASS_USER, isSsoBypassEnabled } from "./utils/auth/devBypass.js";
import { errorHandler, notFoundHandler } from "./middlewares/errorMiddleware.js";
import { externalApi } from "./utils/http/externalApi.js";
import { corsOptions } from "./utils/http/corsOptions.js";
import { checkSessionCookieConfig } from "./utils/auth/sessionCookie.js";
import { checkSecretConfig } from "./utils/auth/secretConfig.js";
dotenv.config();

// Fail fast on missing/default secrets (GB-07), invalid CA files (GB-09), or
// invalid cookie names before binding the server port.
checkSecretConfig();
externalApi();
checkSessionCookieConfig();

if (isSsoBypassEnabled()) {
  console.warn(`BYPASS_SSO is on: POST /api/auth/login-dev signs anyone in as ${DEV_BYPASS_USER.email}.`)
}

const app = express();
app.use(cors(corsOptions()));
app.use(express.json({ limit: '100mb' }));
// JSON only, no form-body parser. A page on another subdomain of the same site
// gets the session cookie sent with its form posts; the JSON routes are safe
// from those only because a form body reaches them unparsed. Uploads parse
// multipart per route, after an Origin check. tests/sameSiteForms.test.ts
// fails if a form-body parser is added (docs/auth-session.md).
app.use(cookieParser());

const port = process.env.PORT || 5000;
app.set('query parser', function (str: string) {
  return qs.parse(str)
})

app.use("/api", routes)
app.use("/api", notFoundHandler);
app.use(errorHandler);

const onListening = () => {
  console.log(`Application is running on port ${port}.`);
};
const server = process.env.HOST
  ? app.listen(Number(port), process.env.HOST, onListening)
  : app.listen(Number(port), onListening);

// As a container's first process, Node gets no default SIGTERM/SIGINT handling,
// so without this `docker stop` waits 10 seconds and then kills the backend.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
