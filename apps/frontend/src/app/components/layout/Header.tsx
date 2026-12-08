"use client";
import { useAuth } from "@/app/context/AuthContext";
import { useMsal } from "@azure/msal-react";
import { useScroll } from "framer-motion";
import Link from "next/link";
import React, { useEffect, useRef, useState } from "react";
import Cookies from "js-cookie";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { FaUser } from "react-icons/fa";
import { IoLogOut } from "react-icons/io5";
import { usePathname, useRouter } from "next/navigation";
import { logout, switchRole } from "@/app/(pages)/login/actions";
import {
  dashboardPathForRole,
  SSO_BYPASS_ENABLED,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import Loading from "../Loading";

const roleLinks: Record<string, { href: string; label: string }[]> = {
  student: [{ href: "/dashboard", label: "Dashboard" }, { href: "/explore", label: "Explore" }],
  lecturer: [{ href: "/dashboard-lecturer", label: "Dashboard" }, { href: "/history-lecturer", label: "History" }],
  scc: [{ href: "/dashboard-scc", label: "Dashboard" }, { href: "/explore", label: "Explore" }],
  hop: [{ href: "/dashboard-hop", label: "Dashboard" }, { href: "/explore", label: "Explore" }],
  admin: [
    { href: "/dashboard-admin", label: "Dashboard" }, { href: "/manage-users", label: "Manage users" },
    { href: "/manage-categories", label: "Categories" }, { href: "/manage-transactions", label: "Transactions" },
    { href: "/manage-student", label: "Students" },
  ],
};

const Header = () => {
  const router = useRouter();
  const pathname = usePathname();
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const { session, setSession, loading: restoringSession } = useAuth();
  const { instance } = useMsal();
  const { scrollYProgress } = useScroll();
  const prevScrollYRef = useRef(0);
  const [expand, setExpand] = useState(true);
  const [onTop, setOnTop] = useState(true);
  const [loading, setLoading] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [openHamburger, setOpenHamburger] = useState(false);

  useEffect(() => {
    const handleScroll = (currentScrollY: number) => {
      if (currentScrollY == 0) setOnTop(true);
      else if (currentScrollY != 0) setOnTop(false);

      if (currentScrollY < 0.1) setExpand(true);
      else if (currentScrollY > prevScrollYRef.current) setExpand(false);
      else if (currentScrollY < prevScrollYRef.current) setExpand(true);

      if (
        currentScrollY - prevScrollYRef.current > 0.15 ||
        currentScrollY - prevScrollYRef.current < -0.15
      ) {
        prevScrollYRef.current = currentScrollY;
      }
    };

    const mediaQuery = window.matchMedia("(max-width: 1535px)");

    const scrollListener = () => {
      if (!mediaQuery.matches) {
        scrollYProgress.onChange(handleScroll);
      }
    };

    scrollListener();

    const resizeListener = () => {
      scrollListener();
    };
    window.addEventListener("resize", resizeListener);

    return () => {
      window.removeEventListener("resize", resizeListener);
      scrollYProgress.clearListeners();
    };
  }, [scrollYProgress]);

  const [prevExpand, setPrevExpand] = useState(expand);
  if (expand !== prevExpand) {
    setPrevExpand(expand);
    setOpenHamburger(false);
  }

  const loginMicrosoft = async () => {
    if (SSO_BYPASS_ENABLED) {
      router.push("/login/microsoft");
      return;
    }

    const loginRequest = {
      scopes: ["openid", "profile", "email", "user.read"],
      prompt: "select_account",
    };

    instance.loginRedirect(loginRequest).catch((error: any) => {
      console.error(error);
    });
  };

  const logoutMicrosoft = async () => {
    setLoading(true);
    setLogoutError(null);
    let appSignedOut = false;
    try {
      try {
        await logout();
      } catch (error) {
        // Until 5.9, a readable cookie can still be removed while offline.
        if (!Cookies.get(SESSION_COOKIE_NAME)) throw error;
        Cookies.remove(SESSION_COOKIE_NAME, { path: "/" });
        if (Cookies.get(SESSION_COOKIE_NAME)) throw error;
      }
      setSession(null);
      appSignedOut = true;
      if (session?.authMethod === "sso") {
        await instance.logoutRedirect();
      } else {
        router.push("/");
      }
    } catch (error) {
      console.error("Logout failed:", error);
      setLogoutError(appSignedOut
        ? "You are signed out of GitBee, but Microsoft sign-out failed. Please sign out of your Microsoft account separately."
        : "Couldn't sign out. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const changeRole = async (role: string) => {
    if (!session) return;
    setLoading(true);
    setRoleError(null);
    try {
      const result = await switchRole(role);
      if (result.success) {
        const data = result.data;
        setSession(data);

        const dashboard = dashboardPathForRole(data.activeRole);
        if (dashboard) router.push(dashboard);
      } else {
        setRoleError(result.message);
      }
    } catch (error) {
      console.error("Role switch failed:", error);
      setRoleError("Couldn't switch roles. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const links = session
    ? roleLinks[session.activeRole.toLowerCase()] ?? []
    : [{ href: "/", label: "Home" }, { href: "/explore", label: "Explore" }];
  const initials = session?.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

  return (
    <header className={`${onTop ? "bg-gray-50" : "bg-transparent"} pointer-events-none fixed left-0 top-0 z-50 flex w-full justify-center px-3 pt-1 lg:px-0 xl:px-16`}>
      <div
        className={`${expand ? "w-full px-4 sm:px-9" : "w-40 px-3"} pointer-events-auto flex min-h-18 items-center justify-between gap-4 rounded-lg bg-gray-50 py-3 transition-[width,box-shadow] duration-300 ${onTop ? "shadow-none" : "shadow-md"}`}
        onMouseEnter={() => setExpand(true)}
        onFocusCapture={() => setExpand(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && openHamburger) {
            setOpenHamburger(false);
            menuButtonRef.current?.focus();
          }
        }}
      >
        <Link href="/" aria-label="GitBee home" className="shrink-0 rounded font-montserrat text-2xl font-bold text-primary-binus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
          <span className="mr-1 rounded-md bg-primary-binus px-2 text-white">Git</span>Bee
        </Link>
        <div className={`${expand ? "flex" : "hidden"} min-w-0 items-center justify-end gap-3 sm:gap-5`}>
          <nav
            id="primary-navigation"
            aria-label="Main navigation"
            className={`${openHamburger ? "block" : "hidden"} fixed inset-x-0 bottom-0 top-20 overflow-y-auto bg-gray-50 px-6 py-5 lg:static lg:block lg:overflow-visible lg:bg-transparent lg:p-0`}
          >
            <ul className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-1">
              {links.map(({ href, label }) => (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={pathname === href || (href !== "/" && pathname.startsWith(`${href}/`)) ? "page" : undefined}
                    onClick={() => setOpenHamburger(false)}
                    className="block whitespace-nowrap rounded-lg px-3 py-3 text-sm text-slate-600 transition-colors hover:bg-white hover:text-primary-binus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus aria-[current=page]:bg-white aria-[current=page]:font-medium aria-[current=page]:text-primary-binus lg:py-2"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {restoringSession ? (
            <p role="status" className="sr-only text-xs text-slate-500 sm:not-sr-only">Restoring session...</p>
          ) : !session ? (
            <button type="button" onClick={loginMicrosoft} className="rounded-lg bg-primary-binus px-4 py-2.5 text-sm font-medium text-white hover:bg-primary-binus/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2">
              Login
            </button>
          ) : (
            <Popover>
              <PopoverTrigger type="button" aria-label={`Account menu for ${session.name}`} className="shrink-0 rounded-full border border-slate-200 bg-white p-0.5 hover:border-primary-binus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2">
                <Avatar>
                  <AvatarFallback className="bg-primary-binus text-sm font-medium text-white">{initials}</AvatarFallback>
                </Avatar>
              </PopoverTrigger>
              <PopoverContent className="w-72 max-w-[calc(100vw-2rem)] p-4">
                {roleError && <p role="alert" className="mb-3 text-sm text-red-600">{roleError}</p>}
                <div className="border-b border-slate-100 pb-4">
                  <p className="break-words text-sm font-medium capitalize text-slate-900">{session.name.toLowerCase()}</p>
                  <p className="mt-1 text-xs text-slate-500">{session.nim}</p>
                  <p className="mt-2 text-xs text-primary-binus">{session.activeRole}</p>
                </div>
                <div className="space-y-1 pt-3">
                  {session.roles.filter((role) => role !== session.activeRole).map((role) => (
                    <button type="button" key={role} disabled={loading} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus disabled:opacity-50" onClick={() => changeRole(role)}>
                      <FaUser aria-hidden="true" className="shrink-0" /> Switch to {role}
                    </button>
                  ))}
                  {session.activeRole === "Student" && (
                    <Link href="/profile" className="flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
                      <FaUser aria-hidden="true" className="shrink-0" /> Profile
                    </Link>
                  )}
                  <button type="button" disabled={loading} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus disabled:opacity-50" onClick={logoutMicrosoft}>
                    <IoLogOut aria-hidden="true" className="h-4 w-4 shrink-0" /> Logout
                  </button>
                </div>
              </PopoverContent>
            </Popover>
          )}
          <button
            ref={menuButtonRef}
            type="button"
            aria-label={openHamburger ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={openHamburger}
            aria-controls="primary-navigation"
            className="relative flex h-11 w-11 shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus lg:hidden"
            onClick={() => setOpenHamburger(!openHamburger)}
          >
            <span aria-hidden="true" className={`h-0.5 w-6 rounded bg-primary-binus transition-transform ${openHamburger ? "translate-y-2 rotate-45" : ""}`} />
            <span aria-hidden="true" className={`h-0.5 w-5 rounded bg-primary-orange transition-opacity ${openHamburger ? "opacity-0" : ""}`} />
            <span aria-hidden="true" className={`h-0.5 w-6 rounded bg-primary-binus transition-transform ${openHamburger ? "-translate-y-2 -rotate-45" : ""}`} />
          </button>
        </div>
      </div>
      {logoutError && <p role="alert" className="pointer-events-auto absolute left-0 top-full w-full bg-white p-4 text-center text-red-600">{logoutError}</p>}
      {loading && <Loading />}
    </header>
  );
};

export default Header;
