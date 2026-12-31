const MIN_PRODUCTION_JWT_SECRET_LENGTH = 32;
const MIN_PRODUCTION_JWT_SECRET_UNIQUE_CHARS = 8;

const FORBIDDEN_DEFAULT_JWT_SECRETS = new Set([
    "change-me",
]);

const WEAK_PRODUCTION_JWT_SECRET_PATTERN =
    /^(change[-_]?me|changeme|secret|default|placeholder|replace[-_]?me|your[-_]?jwt[-_]?secret|example)/i;

const FORBIDDEN_PRODUCTION_DB_PASSWORDS = new Set([
    "admin",
]);

const GENERATE_JWT_SECRET_HINT =
    'Generate one with `openssl rand -hex 32` (or `node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"`)';

const GENERATE_DB_PASSWORD_HINT =
    'Generate a strong password (e.g. `openssl rand -hex 24`) and set MYSQL_ROOT_PASSWORD / DATABASE_URL';

/**
 * Validates JWT_SECRET at module load and server startup (GB-07).
 * Never accepts missing values or the old committed default `change-me`.
 * In production, also enforces minimum length and rejects obvious placeholders
 * or trivially repeated low-entropy strings.
 */
export function validateJwtSecret(
    rawSecret: string | undefined,
    nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
    const trimmed = rawSecret?.trim() ?? "";
    if (!trimmed) {
        throw new Error(`JWT_SECRET is not configured. ${GENERATE_JWT_SECRET_HINT}.`);
    }

    if (FORBIDDEN_DEFAULT_JWT_SECRETS.has(trimmed.toLowerCase())) {
        throw new Error(
            `JWT_SECRET must not use the insecure default value "change-me". ${GENERATE_JWT_SECRET_HINT}.`,
        );
    }

    if (nodeEnv === "production") {
        if (trimmed.length < MIN_PRODUCTION_JWT_SECRET_LENGTH) {
            throw new Error(
                `JWT_SECRET must be at least ${MIN_PRODUCTION_JWT_SECRET_LENGTH} characters in production. ${GENERATE_JWT_SECRET_HINT}.`,
            );
        }
        if (WEAK_PRODUCTION_JWT_SECRET_PATTERN.test(trimmed)) {
            throw new Error(
                `JWT_SECRET looks like a placeholder value and cannot be used in production. ${GENERATE_JWT_SECRET_HINT}.`,
            );
        }
        if (new Set(trimmed).size < MIN_PRODUCTION_JWT_SECRET_UNIQUE_CHARS) {
            throw new Error(
                `JWT_SECRET has too little entropy for production. ${GENERATE_JWT_SECRET_HINT}.`,
            );
        }
    }

    return rawSecret!;
}

/**
 * Validates DATABASE_URL at server startup (GB-07).
 * Ensures a valid URL is configured; in production, refuses empty passwords
 * and the old committed default password `admin`.
 */
export function validateDatabaseUrl(
    rawDatabaseUrl: string | undefined,
    nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
    const trimmed = rawDatabaseUrl?.trim() ?? "";
    if (!trimmed) {
        throw new Error(`DATABASE_URL is not configured. ${GENERATE_DB_PASSWORD_HINT}.`);
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        throw new Error("DATABASE_URL is not a valid URL.");
    }

    if (nodeEnv === "production") {
        let password = parsed.password;
        try {
            password = decodeURIComponent(password);
        } catch {
            // Keep raw password string if it contains an unescaped percent sign.
        }
        if (!password.trim()) {
            throw new Error(
                `DATABASE_URL must include a non-empty password in production. ${GENERATE_DB_PASSWORD_HINT}.`,
            );
        }
        if (FORBIDDEN_PRODUCTION_DB_PASSWORDS.has(password.trim().toLowerCase())) {
            throw new Error(
                `DATABASE_URL must not use the default "admin" password in production. ${GENERATE_DB_PASSWORD_HINT}.`,
            );
        }
    }

    return trimmed;
}

/** Called at server startup so missing or insecure secrets stop boot immediately. */
export function checkSecretConfig(env: NodeJS.ProcessEnv = process.env) {
    validateJwtSecret(env.JWT_SECRET, env.NODE_ENV);
    validateDatabaseUrl(env.DATABASE_URL, env.NODE_ENV);
}
