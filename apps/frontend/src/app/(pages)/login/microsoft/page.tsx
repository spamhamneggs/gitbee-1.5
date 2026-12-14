"use client";
import { InteractionRequiredAuthError } from "@azure/msal-browser";
import { useMsal } from "@azure/msal-react";
import Link from "next/link";
import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getSession, login, loginDevBypass } from "../actions";
import { useAuth } from "@/app/context/AuthContext";
import { dashboardPathForRole, SSO_BYPASS_ENABLED } from "@/lib/auth";

const MICROSOFT_SCOPES = ["openid", "profile", "email", "user.read"];

const isInteractionRequired = (error: unknown): boolean =>
  error instanceof InteractionRequiredAuthError ||
  (typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "InteractionRequiredAuthError");

const Page = () => {
  const { session, setSession, loading } = useAuth();
  const { instance, inProgress, accounts } = useMsal();
  const router = useRouter();
  const bypassStartedRef = useRef(false);
  const ssoStartedRef = useRef(false);
  const [loginError, setLoginError] = useState<{
    title: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (loading) return;
    // Another tab can remove the cookie while this tab keeps its identity.
    if (session) {
      const controller = new AbortController();
      getSession(controller.signal)
        .then((current) => {
          if (controller.signal.aborted) return;
          if (!current) {
            setSession(null);
            return;
          }
          const destination = dashboardPathForRole(current.activeRole);
          if (!destination) {
            setLoginError({
              title: "Sign-in failed",
              message: `Your account role "${current.activeRole}" does not have a dashboard assigned. Please contact an administrator.`,
            });
            return;
          }
          router.push(destination);
        })
        .catch(() => {
          if (!controller.signal.aborted) router.push("/");
        });
      return () => controller.abort();
    }

    const handleRedirect = async () => {
      if (SSO_BYPASS_ENABLED) {
        if (bypassStartedRef.current) return;
        bypassStartedRef.current = true;
        const result = await loginDevBypass();
        if (result.success) {
          const destination = dashboardPathForRole(result.data.activeRole);
          if (!destination) {
            setLoginError({
              title: "Dev login failed",
              message: `Your account role "${result.data.activeRole}" does not have a dashboard assigned. Please contact an administrator.`,
            });
            return;
          }
          setSession(result.data);
          router.push(destination);
        } else {
          // Stay here with the reason: sending the developer home just makes
          // the next login attempt fail the same way, unexplained.
          setLoginError({
            title: "Dev login failed",
            message: result.message ?? "Dev login failed.",
          });
        }
        return;
      }

      if (inProgress === "none" && accounts.length > 0) {
        if (ssoStartedRef.current) return;
        ssoStartedRef.current = true;

        const account = accounts[0];
        if (!account) {
          setLoginError({
            title: "Sign-in failed",
            message: "No Microsoft account was found. Please try signing in again.",
          });
          return;
        }

        let idToken: string | undefined;
        try {
          const response = await instance.acquireTokenSilent({
            account,
            scopes: MICROSOFT_SCOPES,
          });
          idToken = response?.idToken;
        } catch (error) {
          if (isInteractionRequired(error)) {
            try {
              if (typeof instance.acquireTokenRedirect === "function") {
                await instance.acquireTokenRedirect({
                  account,
                  scopes: MICROSOFT_SCOPES,
                });
              } else {
                await instance.loginRedirect({
                  account,
                  scopes: MICROSOFT_SCOPES,
                });
              }
              return;
            } catch (interactiveError) {
              console.error(
                "An error occurred during interactive Microsoft sign-in:",
                interactiveError
              );
              setLoginError({
                title: "Sign-in failed",
                message:
                  "Could not open Microsoft sign-in. Please return home and try again.",
              });
              return;
            }
          }
          console.error("An error occurred while acquiring Microsoft token:", error);
          const errorMessage =
            typeof error === "object" &&
            error !== null &&
            "message" in error &&
            typeof error.message === "string" &&
            error.message.trim()
              ? error.message
              : "Could not verify your Microsoft session. Please try signing in again.";
          setLoginError({
            title: "Sign-in failed",
            message: errorMessage,
          });
          return;
        }

        if (!idToken) {
          setLoginError({
            title: "Sign-in failed",
            message:
              "Microsoft did not return an ID token. Please try signing in again.",
          });
          return;
        }

        const result = await login(idToken);
        if (!result.success) {
          setLoginError({
            title: "Sign-in failed",
            message: result.message || "Microsoft sign-in failed. Please try again.",
          });
          return;
        }

        const destination = dashboardPathForRole(result.data.activeRole);
        if (!destination) {
          setLoginError({
            title: "Sign-in failed",
            message: `Your account role "${result.data.activeRole}" does not have a dashboard assigned. Please contact an administrator.`,
          });
          return;
        }

        setSession(result.data);
        router.push(destination);
      } else if (inProgress === "none" && accounts.length <= 0) {
        router.push("/");
      }
    };

    void handleRedirect();
  }, [instance, accounts, inProgress, router, setSession, session, loading]);

  if (loginError) {
    return (
      <div className="fixed z-[100] bg-white w-screen h-screen flex justify-center items-center px-6">
        <div className="max-w-xl flex flex-col gap-4 items-center text-center">
          <h1 className="font-montserrat font-bold text-2xl text-primary-binus">
            {loginError.title}
          </h1>
          <p role="alert" className="text-gray-700 break-words">
            {loginError.message}
          </p>
          <Link href="/" className="text-primary-orange underline">
            Back to home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed z-[100] bg-white w-screen h-screen flex justify-center items-center">
      <div className="flex-col gap-4 w-full flex items-center justify-center">
        <h1 className="font-montserrat font-bold text-2xl text-primary-binus absolute animate-pulse">
          <span className="bg-primary-binus text-white px-2 rounded-md mr-1">
            Git
          </span>
          Bee
        </h1>
        <div className="w-36 h-36 border-8 text-primary-orange text-4xl animate-spin border-gray-300 flex items-center justify-center border-t-primary-orange rounded-full"></div>
      </div>
    </div>
  );
};

export default Page;
