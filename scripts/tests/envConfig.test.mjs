import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseEnv, resolveMicrosoftSsoConfig, resolveRequiredSecrets } from "../envConfig.mjs";

describe("env examples", () => {
  const example = (path) => parseEnv(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"));

  it("give the backend and frontend the same __Host- session cookie name", () => {
    const name = example(".env.example").COOKIE_NAME;
    // Browsers then refuse a session cookie planted by another subdomain (docs/auth-session.md).
    assert.match(name, /^__Host-/);
    assert.equal(example("apps/backend/.env.example").COOKIE_NAME, name);
    // The frontend's proxy reads the session cookie by this name.
    assert.equal(example("apps/frontend/.env.example").NEXT_PUBLIC_COOKIE_NAME, name);
  });

  it("ship no working defaults for JWT_SECRET or MySQL passwords (GB-07)", () => {
    const rootExample = example(".env.example");
    const backendExample = example("apps/backend/.env.example");
    const frontendExample = example("apps/frontend/.env.example");

    assert.equal(rootExample.JWT_SECRET, "");
    assert.equal(rootExample.MYSQL_ROOT_PASSWORD, "");
    assert.equal(rootExample.DATABASE_URL, "");
    assert.equal(rootExample.DATABASE_URL_DOCKER, "");
    assert.equal(backendExample.JWT_SECRET, "");
    assert.equal(backendExample.DATABASE_URL, "");
    assert.equal(frontendExample.JWT_SECRET, "");

    const compose = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");
    assert.doesNotMatch(compose, /:-change-me\b/);
    assert.doesNotMatch(compose, /:-admin\b/);
    assert.doesNotMatch(compose, /-padmin\b/);
    assert.doesNotMatch(compose, /root:admin@/);
    assert.match(compose, /\$\{MYSQL_ROOT_PASSWORD:\?/);
    assert.equal((compose.match(/\$\{JWT_SECRET:\?/g) ?? []).length, 2);
  });
});

describe("required secrets resolution", () => {
  it("rejects missing or default JWT_SECRET and MYSQL_ROOT_PASSWORD", () => {
    assert.throws(() => resolveRequiredSecrets({}), /JWT_SECRET/);
    assert.throws(() => resolveRequiredSecrets({ JWT_SECRET: "change-me", MYSQL_ROOT_PASSWORD: "strong-password" }), /JWT_SECRET/);
    assert.throws(() => resolveRequiredSecrets({ JWT_SECRET: "a".repeat(64) }), /MYSQL_ROOT_PASSWORD/);
    assert.throws(() => resolveRequiredSecrets({ JWT_SECRET: "a".repeat(64), MYSQL_ROOT_PASSWORD: "admin" }), /MYSQL_ROOT_PASSWORD/);
  });

  it("rejects the old admin password in either database URL", () => {
    const secrets = { JWT_SECRET: "a".repeat(64), MYSQL_ROOT_PASSWORD: "strong-password" };
    for (const name of ["DATABASE_URL", "DATABASE_URL_DOCKER"]) {
      for (const password of ["admin", "ADMIN", "%61dmin"]) {
        assert.throws(
          () => resolveRequiredSecrets({ ...secrets, [name]: `mysql://root:${password}@localhost:3306/gitbee` }),
          new RegExp(`^Error: ${name} still`),
        );
      }
    }
  });

  it("derives DATABASE_URL with an encoded password when not explicitly set", () => {
    const resolved = resolveRequiredSecrets({
      JWT_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      MYSQL_ROOT_PASSWORD: "p@ss/word#1",
      MYSQL_PORT: "3307",
      MYSQL_DATABASE: "gitbee_local",
    });
    assert.equal(resolved.databaseUrl, "mysql://root:p%40ss%2Fword%231@localhost:3307/gitbee_local");
  });

  it("preserves an explicit DATABASE_URL", () => {
    const resolved = resolveRequiredSecrets({
      JWT_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      DATABASE_URL: "mysql://appuser:custompass@db.internal:3306/gitbee",
    });
    assert.equal(resolved.databaseUrl, "mysql://appuser:custompass@db.internal:3306/gitbee");
  });
});

describe("Microsoft SSO env synchronization", () => {
  it("uses trimmed, unquoted backend overrides before public frontend settings", () => {
    const values = parseEnv([
      'MICROSOFT_TENANT_ID=" backend-tenant "',
      "MICROSOFT_CLIENT_ID=' backend-client '",
      'NEXT_PUBLIC_TENANT_ID="frontend-tenant"',
      "NEXT_PUBLIC_CLIENT_ID='frontend-client'",
    ].join("\n"));

    assert.deepEqual(resolveMicrosoftSsoConfig(values), {
      tenantId: "backend-tenant",
      clientId: "backend-client",
      allowedTenantIds: "",
    });
  });

  it("falls back from blank overrides and returns empty values when both sources are blank", () => {
    const values = parseEnv([
      'MICROSOFT_TENANT_ID="   "',
      "MICROSOFT_CLIENT_ID=",
      'NEXT_PUBLIC_TENANT_ID=" frontend-tenant "',
      "NEXT_PUBLIC_CLIENT_ID=' frontend-client '",
    ].join("\n"));

    assert.deepEqual(resolveMicrosoftSsoConfig(values), {
      tenantId: "frontend-tenant",
      clientId: "frontend-client",
      allowedTenantIds: "",
    });
    assert.deepEqual(resolveMicrosoftSsoConfig(parseEnv(
      'MICROSOFT_TENANT_ID=""\nNEXT_PUBLIC_TENANT_ID=" "\nMICROSOFT_CLIENT_ID=\'\'',
    )), {
      tenantId: "",
      clientId: "",
      allowedTenantIds: "",
    });
  });

  it("derives an allowed tenant from a GUID tenant and preserves explicit common allowlists", () => {
    const guid = "11111111-2222-4333-8444-555555555555";
    assert.equal(resolveMicrosoftSsoConfig(parseEnv(
      `MICROSOFT_TENANT_ID=${guid}\nMICROSOFT_CLIENT_ID=client`,
    )).allowedTenantIds, guid);
    assert.equal(resolveMicrosoftSsoConfig(parseEnv(
      'MICROSOFT_TENANT_ID=common\nMICROSOFT_ALLOWED_TENANT_IDS="guid-one,guid-two"',
    )).allowedTenantIds, "guid-one,guid-two");
  });
});
