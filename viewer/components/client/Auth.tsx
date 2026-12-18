"use client";
import { useState, type FormEvent } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { request } from "@/lib/projects";
import { Header, Alert, message } from "./Common";

export type AuthMode = "login" | "signup" | "verify-email" | "forgot-password" | "reset-password";

/** Per mode: heading, API action, submit label and the confirmation shown afterwards. */
const MODES: Record<AuthMode, { title: string; action: string; submit: string; done?: string }> = {
  login: { title: "Sign in", action: "login", submit: "Sign in" },
  signup: { title: "Create account", action: "signup", submit: "Create account" },
  "verify-email": { title: "Check your email", action: "resend", submit: "Resend email", done: "Check your inbox." },
  "forgot-password": { title: "Reset password", action: "forgot", submit: "Send link", done: "Check your inbox." },
  "reset-password": { title: "New password", action: "reset", submit: "Save password", done: "Password changed." },
};

const safeNext = (next: string | null) =>
  next?.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/projects";

export default function Auth({ mode }: { mode: AuthMode }) {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get("token");
  const verifying = mode === "verify-email" && !!token;
  const { title, action, submit, done } = verifying
    ? { title: "Verify email", action: "verify", submit: "Verify email", done: "Email verified." }
    : MODES[mode];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request(`/api/auth/${action}`, { ...Object.fromEntries(new FormData(e.currentTarget)), token });
      if (mode === "login") {
        router.replace(safeNext(params.get("next")));
        router.refresh();
      } else if (mode === "signup") {
        router.push("/verify-email");
      } else {
        setNotice(done ?? "");
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const email = mode === "login" || mode === "signup" || mode === "forgot-password" || (mode === "verify-email" && !token);
  const password = mode === "login" || mode === "signup" || mode === "reset-password";
  return (
    <div className="page">
      <Header nav="none" />
      <main className="auth">
        <h1>{title}</h1>
        {error && <Alert message={error} />}
        {notice ? (
          <div className="form" role="status">
            <p>{notice}</p>
            <Link className="btn btn-primary" href="/login">
              Sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={send} className="form">
            {mode === "signup" && (
              <label className="field">
                Name
                <input className="input" name="name" autoComplete="name" maxLength={120} required />
              </label>
            )}
            {email && (
              <label className="field">
                Email
                <input className="input" name="email" type="email" autoComplete="email" required />
              </label>
            )}
            {password && (
              <div className="field">
                <span className="field-row">
                  <label htmlFor="password">Password</label>
                  {mode === "login" && <Link href="/forgot-password">Forgot?</Link>}
                </span>
                <input
                  id="password"
                  className="input"
                  name="password"
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  minLength={mode === "login" ? undefined : 12}
                  maxLength={256}
                  required
                />
              </div>
            )}
            <button className="btn btn-primary" disabled={busy} aria-busy={busy}>
              {busy && <span className="spinner" aria-hidden />}
              {submit}
            </button>
          </form>
        )}
        <p className="auth-switch">
          {mode === "login" ? <Link href="/signup">Create account</Link> : <Link href="/login">Sign in</Link>}
        </p>
      </main>
    </div>
  );
}
