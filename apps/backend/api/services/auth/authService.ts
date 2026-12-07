import { prisma } from "../../prisma/client.js";
import { hashPassword, verifyPassword } from "../../utils/auth/password.js";
import { DEV_BYPASS_USER } from "../../utils/auth/devBypass.js";
import { ServiceError } from "../../utils/response/response.js";
import { getLocalNim, getLocalRoles } from "../../utils/auth/auth.js";

const DUMMY_PASSWORD_HASH = "scrypt$16384$8$1$Z2l0YmVlLWxvY2FsLWxvZ2luLWR1bW15LXNhbHQ=$wFAFffXSmSnjf95eUXNLQGx6IOgpXcbt/0yauPvSta/wt3Y85e6A9x17lhMJV8LyAqARq+3zt0t6doSwyqIfeA==";

const localUserSelect = {
    id: true,
    email: true,
    name: true,
    role: true,
    user_type: true,
    student_id: true,
    binusian_id: true,
    lecturer_code: true,
    credential_version: true,
} as const;

const ssoUserSelect = {
    id: true,
    lecturer_code: true,
    student_id: true,
    binusian_id: true,
    email: true,
    role: true,
    user_type: true,
    credential_version: true,
    microsoft_tenant_id: true,
    microsoft_subject: true,
} as const;

export default class AuthService {
    /**
     * The account for a local credential login (email, NIM, or lecturer code),
     * or null. Unknown accounts and accounts without a password still pay for
     * one hash, so response time doesn't reveal which identifiers exist.
     */
    static async verifyLocalLogin(
        identifier: string,
        password: string,
        onUserResolved?: (userId: number) => boolean
    ) {
        const trimmed = identifier.trim();
        if (!trimmed) {
            await verifyPassword(password, DUMMY_PASSWORD_HASH);
            return null;
        }

        const user = trimmed.includes("@")
            ? await prisma.user.findUnique({
                  where: { email: trimmed.toLowerCase() },
                  select: localUserSelect,
              })
            : await prisma.user.findFirst({
                  where: {
                      OR: [
                          { student_id: trimmed },
                          { lecturer_code: trimmed.toUpperCase() },
                      ],
                  },
                  select: localUserSelect,
              });

        if (!user) {
            await verifyPassword(password, DUMMY_PASSWORD_HASH);
            return null;
        }

        if (onUserResolved?.(user.id)) {
            return null;
        }

        // The shared Prisma client masks User.password in query results.
        const credentials = await prisma.$queryRaw<Array<{ password: string | null }>>`
            SELECT password FROM user WHERE id = ${user.id} LIMIT 1
        `;
        const passwordHash = credentials[0]?.password;
        if (!passwordHash) {
            await verifyPassword(password, DUMMY_PASSWORD_HASH);
            return null;
        }
        if (!(await verifyPassword(password, passwordHash))) {
            return null;
        }
        return user;
    }

    static findLocalUser(id: number) {
        return prisma.user.findUnique({
            where: { id },
            select: localUserSelect,
        });
    }

    /**
     * Replaces the user's password after checking the current one, and bumps
     * credential_version so every other session stops working. Returns the
     * account as it is after the change.
     */
    static async changePassword(userId: number, currentPassword: string, newPassword: string) {
        const user = await AuthService.findLocalUser(userId);
        if (!user) {
            throw new ServiceError("Unauthorized", 401);
        }

        const credentials = await prisma.$queryRaw<Array<{ password: string | null }>>`
            SELECT password FROM user WHERE id = ${userId} LIMIT 1
        `;
        const passwordHash = credentials[0]?.password;
        if (!passwordHash || !(await verifyPassword(currentPassword, passwordHash))) {
            throw new ServiceError("Invalid current password", 401);
        }

        const updatedVersion = user.credential_version + 1;
        await prisma.user.update({
            where: { id: userId },
            data: {
                password: await hashPassword(newPassword),
                credential_version: { increment: 1 },
            },
        });
        return { ...user, credential_version: updatedVersion };
    }

    /** The local dev admin used by the SSO bypass, created on first use. */
    static upsertDevBypassUser() {
        return prisma.user.upsert({
            where: { email: DEV_BYPASS_USER.email },
            update: {},
            create: DEV_BYPASS_USER,
            select: localUserSelect,
        });
    }

    /**
     * Resolve a Microsoft identity only to a GitBee user pre-bound to its
     * tenant and immutable subject. No mutable profile claim is used to
     * select or provision a GitBee account.
     */
    static async resolveSsoAccount(microsoftTenantId: string, microsoftSubject: string) {
        const user = await prisma.user.findUnique({
            where: {
                microsoft_tenant_id_microsoft_subject: {
                    microsoft_tenant_id: microsoftTenantId,
                    microsoft_subject: microsoftSubject,
                },
            },
            select: ssoUserSelect,
        });
        if (!user) {
            throw new ServiceError(
                "Microsoft account is not linked to a GitBee account. Please contact an administrator.",
                403,
            );
        }

        const roles = getLocalRoles(user);
        if (roles.length === 0) {
            throw new ServiceError("Invalid account role", 403);
        }
        const isStaff = !roles.includes("Student");
        const nim = getLocalNim(user);
        if (!isStaff && !nim) {
            throw new ServiceError("Student account is missing its student_id (NIM). Please contact an administrator.", 401);
        }

        return { user, isStaff, roles, nim, username: user.binusian_id ?? "" };
    }
}
