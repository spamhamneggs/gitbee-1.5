"use client";  

import { MsalProvider } from "@azure/msal-react";
import { type Configuration, PublicClientApplication } from "@azure/msal-browser";
import type { ReactNode } from "react";

const msalConfig: Configuration = {
  auth: {
    clientId: process.env.NEXT_PUBLIC_CLIENT_ID || "",
    authority: process.env.NEXT_PUBLIC_TENANT_ID || "",
    redirectUri: process.env.NEXT_PUBLIC_REDIRECT_URI || "",
    postLogoutRedirectUri:
      process.env.NEXT_PUBLIC_POST_LOGOUT_REDIRECT_URI || "",
  },
  cache: {
    // Given "", MSAL would forget its accounts on every page load.
    cacheLocation: process.env.NEXT_PUBLIC_CACHE_LOCATION || "sessionStorage",
  },
  system: {
    // MSAL 5.32 turned this on by default: sign-in through Windows for browsers
    // with Microsoft's "Windows Accounts" extension. Test it with a real account
    // on a managed PC before turning it on.
    allowPlatformBroker: false,
  },
};

const msalInstance = new PublicClientApplication(msalConfig);

export default function MsalProviderWrapper({
  children,
}: {
  children: ReactNode;
}) {
  return <MsalProvider instance={msalInstance}>{children}</MsalProvider>;
}
