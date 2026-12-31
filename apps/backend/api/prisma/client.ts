import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "./generated/prisma/client.js";
import { validateDatabaseUrl } from "../utils/auth/secretConfig.js";

const databaseUrl = validateDatabaseUrl(process.env.DATABASE_URL, process.env.NODE_ENV);
const adapter = new PrismaMariaDb(databaseUrl);

export const prisma = new PrismaClient({ adapter }).$extends({
  result: {
    user: {
      password: {
        needs: {},
        compute() {
          return undefined;
        },
      },
    },
  },
});
