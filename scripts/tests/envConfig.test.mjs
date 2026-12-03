import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEnv, resolveMicrosoftSsoConfig } from "../envConfig.mjs";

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
    });
    assert.deepEqual(resolveMicrosoftSsoConfig(parseEnv(
      'MICROSOFT_TENANT_ID=""\nNEXT_PUBLIC_TENANT_ID=" "\nMICROSOFT_CLIENT_ID=\'\'',
    )), {
      tenantId: "",
      clientId: "",
    });
  });
});
