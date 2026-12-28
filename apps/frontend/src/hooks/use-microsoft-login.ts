import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMsal } from "@azure/msal-react";
import { MICROSOFT_LOGIN_REQUEST, SSO_BYPASS_ENABLED } from "@/lib/auth";

// The person came back with the Back button, or clicked twice.
const NOT_A_FAILURE = new Set(["user_cancelled", "interaction_in_progress"]);

/** Opens Microsoft sign-in, for the login buttons outside /login. */
export function useMicrosoftLogin() {
  const router = useRouter();
  const { instance, inProgress } = useMsal();
  const [loginError, setLoginError] = useState<string | null>(null);
  // MSAL refuses a login while it starts up and while another one is opening.
  const loginDisabled = !SSO_BYPASS_ENABLED && inProgress !== "none";

  const loginMicrosoft = async () => {
    if (loginDisabled) return;
    if (SSO_BYPASS_ENABLED) {
      router.push("/login/microsoft");
      return;
    }

    setLoginError(null);
    try {
      await instance.loginRedirect(MICROSOFT_LOGIN_REQUEST);
    } catch (error) {
      if (NOT_A_FAILURE.has((error as { errorCode: string }).errorCode)) return;
      console.error("Microsoft sign-in didn't open:", error);
      setLoginError("Couldn't open Microsoft sign-in. Please try again.");
    }
  };

  return { loginMicrosoft, loginError, loginDisabled };
}
