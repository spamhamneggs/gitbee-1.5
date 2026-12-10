import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseEnv, resolveMicrosoftSsoConfig } from "../envConfig.mjs";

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
