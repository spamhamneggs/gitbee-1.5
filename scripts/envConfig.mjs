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
  return {
    tenantId: firstNonEmptyValue(values.MICROSOFT_TENANT_ID, values.NEXT_PUBLIC_TENANT_ID),
    clientId: firstNonEmptyValue(values.MICROSOFT_CLIENT_ID, values.NEXT_PUBLIC_CLIENT_ID),
  };
}
