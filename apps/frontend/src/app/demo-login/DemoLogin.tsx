"use client";
import { useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { dashboardPathForRole } from "@/lib/auth";
import styles from "../data-demo/demo.module.css";

export default function DemoLogin() {
  const [email, setEmail] = useState("admin@example.test");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await apiFetch<{ Role?: string[]; ActiveRole?: string }>(
      "auth/login-local",
      {
        method: "POST",
        body: { email, password },
        fallbackMessage: "Login failed. Check your credentials.",
        networkErrorMessage: "Unable to reach the backend.",
      },
    );
    if (!result.success) {
      setError(result.message);
      setBusy(false);
      return;
    }
    window.location.assign(
      result.data?.Role?.includes("Admin")
        ? "/data-demo"
        : (dashboardPathForRole(result.data?.ActiveRole ?? "") ?? "/"),
    );
  }
  return (
    <div className={styles.root}>
      <div className={styles.login}>
        <p className={styles.eyebrow}>GITBEE · LOCAL DEMO</p>
        <h1>Ready to explore?</h1>
        <p>
          Sign in with the seeded administrator to import sample files and
          inspect the database.
        </p>
        <form onSubmit={submit} className={styles.form}>
          <label>
            Email
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button disabled={busy} className={styles.primary}>
            {busy ? "Signing in…" : "Open the demo →"}
          </button>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </form>
        <p className={styles.muted}>
          Use the demo credentials in the setup guide. This uses the app’s local
          account login.
        </p>
      </div>
    </div>
  );
}
