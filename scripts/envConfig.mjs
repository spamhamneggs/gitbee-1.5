export function parseEnv(contents) {
  const env = {};

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) continue;

    const key = line.slice(0, separatorIndex).trim();
    let value = line.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    env[key] = value;
  }

  return env;
}

function firstNonEmptyValue(...values) {
  return values.find((value) => typeof value === "string" && value.trim() !== "")?.trim() || "";
}

export function resolveMicrosoftSsoConfig(values) {
  const tenantId = firstNonEmptyValue(values.MICROSOFT_TENANT_ID, values.NEXT_PUBLIC_TENANT_ID);
  const explicitAllowed = typeof values.MICROSOFT_ALLOWED_TENANT_IDS === "string"
    ? values.MICROSOFT_ALLOWED_TENANT_IDS.trim()
    : "";
  const isGuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId);
  const allowedTenantIds = explicitAllowed || (isGuid ? tenantId : "");
  return {
    tenantId,
    clientId: firstNonEmptyValue(values.MICROSOFT_CLIENT_ID, values.NEXT_PUBLIC_CLIENT_ID),
    allowedTenantIds,
  };
}

function usesDefaultPassword(databaseUrl) {
  try {
    return decodeURIComponent(new URL(databaseUrl).password).trim().toLowerCase() === "admin";
  } catch {
    return false; // Not a valid URL; the backend refuses it at startup.
  }
}

export function resolveRequiredSecrets(values) {
  const jwtSecret = typeof values.JWT_SECRET === "string" ? values.JWT_SECRET.trim() : "";
  if (!jwtSecret || jwtSecret.toLowerCase() === "change-me") {
    throw new Error(
      'JWT_SECRET must be set to a strong random value in `.env` (not "change-me"). ' +
        'Generate one with `openssl rand -hex 32` or `node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"`.',
    );
  }

  const mysqlRootPassword = typeof values.MYSQL_ROOT_PASSWORD === "string"
    ? values.MYSQL_ROOT_PASSWORD.trim()
    : "";
  if (mysqlRootPassword.toLowerCase() === "admin") {
    throw new Error(
      'MYSQL_ROOT_PASSWORD must not use the insecure default "admin". ' +
        'Generate one with `openssl rand -hex 24` or `node -e "console.log(require(\'crypto\').randomBytes(24).toString(\'hex\'))"`.',
    );
  }

  for (const name of ["DATABASE_URL", "DATABASE_URL_DOCKER"]) {
    if (usesDefaultPassword(values[name])) {
      throw new Error(
        `${name} still uses the insecure default password "admin". Clear it in \`.env\` so it is derived from ` +
          'MYSQL_ROOT_PASSWORD, and see "Moving off the old `admin` password" in README.md for an existing database.',
      );
    }
  }

  const explicitDatabaseUrl = typeof values.DATABASE_URL === "string"
    ? values.DATABASE_URL.trim()
    : "";
  if (explicitDatabaseUrl) {
    return { jwtSecret, databaseUrl: explicitDatabaseUrl };
  }

  if (!mysqlRootPassword) {
    throw new Error(
      "MYSQL_ROOT_PASSWORD (or an explicit DATABASE_URL) must be set in `.env`. " +
        'Generate one with `openssl rand -hex 24` or `node -e "console.log(require(\'crypto\').randomBytes(24).toString(\'hex\'))"`.',
    );
  }

  const port = firstNonEmptyValue(values.MYSQL_PORT) || "3306";
  const database = firstNonEmptyValue(values.MYSQL_DATABASE) || "gitbee";
  const databaseUrl = `mysql://root:${encodeURIComponent(mysqlRootPassword)}@localhost:${port}/${database}`;
  return { jwtSecret, databaseUrl };
}
