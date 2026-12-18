"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useState, useEffect, useCallback, type ReactNode } from "react";
import { Brand } from "../Brand";
import { request, RequestError } from "@/lib/projects";

function PublicNavigation() {
  const [authenticated, setAuthenticated] = useState(false);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        await request("/api/auth/session");
        if (active) setAuthenticated(true);
      } catch (e) {
        if (active && e instanceof RequestError && e.status === 401) setAuthenticated(false);
      }
    }
    const checkSession = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    checkSession();
    window.addEventListener("focus", checkSession);
    document.addEventListener("visibilitychange", checkSession);
    return () => {
      active = false;
      window.removeEventListener("focus", checkSession);
      document.removeEventListener("visibilitychange", checkSession);
    };
  }, []);
  return (
    <Link className="btn" href={authenticated ? "/projects" : "/login"}>
      {authenticated ? "Projects" : "Log in"}
    </Link>
  );
}

function SignOut() {
  const router = useRouter();
  const [error, setError] = useState("");
  return (
    <>
      <button
        className="btn btn-ghost"
        onClick={async () => {
          try {
            await request("/api/auth/logout", {});
            router.replace("/login");
            router.refresh();
          } catch (e) {
            setError(message(e));
          }
        }}
      >
        Sign out
      </button>
      {error && <Alert message={error} />}
    </>
  );
}

export type Crumb = { href: string; label: string };

/**
 * The one bar at the top of every page: brand, where you are, what you can do here.
 * `nav`: "account" for signed-in pages, "public" for the landing page and viewer, "none" for auth forms.
 */
export function Header({
  nav = "public",
  crumbs = [],
  title,
  actions,
}: {
  nav?: "account" | "public" | "none";
  crumbs?: Crumb[];
  title?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="bar">
      <Link className="bar-home" href={nav === "account" ? "/projects" : "/"} aria-label="MrInterop home">
        <Brand />
      </Link>
      {(crumbs.length > 0 || title) && (
        <div className="crumbs">
          {crumbs.map((c) => (
            <Fragment key={c.href}>
              <Link href={c.href}>{c.label}</Link>
              <span className="crumb-sep" aria-hidden>/</span>
            </Fragment>
          ))}
          {title && <h1 className="bar-title">{title}</h1>}
        </div>
      )}
      <div className="grow" />
      {actions && <div className="bar-actions">{actions}</div>}
      {nav !== "none" && (
        <nav className="bar-nav" aria-label="Main navigation">
          <a className="btn btn-ghost" href="/docs">Docs</a>
          {nav === "account" ? (
            <>
              <Link className="btn btn-ghost" href="/viewer"><Icon name="eye" />Viewer</Link>
              <SignOut />
            </>
          ) : (
            <PublicNavigation />
          )}
        </nav>
      )}
    </header>
  );
}

export const message = (e: unknown) => (e instanceof Error ? e.message : "Please try again.");

export function Alert({ message }: { message: string }) {
  return (
    <p className="alert" role="alert">
      {message}
    </p>
  );
}

/** A centered, quiet message for an empty or waiting area. */
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

const STATUS: Record<string, string> = {
  queued: "Queued",
  running: "Processing",
  ready: "Ready",
  succeeded: "Completed",
  failed: "Failed",
};
export function Status({ value }: { value: string }) {
  return (
    <span className="status" data-status={value}>
      {(value === "queued" || value === "running") && <span className="spinner" aria-hidden />}
      {STATUS[value] ?? value}
    </span>
  );
}

export function useResource<T>(url: string, poll = false) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const router = useRouter();
  const path = usePathname();
  const refresh = useCallback(async () => {
    try {
      const value = await request<T>(url);
      setData(value);
      setError("");
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(path)}`);
      } else if (e instanceof RequestError && e.status === 403) {
        router.replace("/verify-email");
      } else {
        setError(e instanceof Error ? e.message : "Unable to load this page.");
      }
    }
  }, [url, router, path]);
  useEffect(() => {
    let active = true;
    const load = () => {
      if (active && document.visibilityState === "visible") void refresh();
    };
    load();
    const timer = poll ? setInterval(load, 2000) : null;
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [refresh, poll]);
  return { data, error, refresh };
}

/** A whole page that is still loading, or failed to. */
export function Loading({ error }: { error?: string }) {
  return (
    <div className="page">
      <Header nav="account" />
      {error ? (
        <Empty>
          <Alert message={error} />
          <button className="btn" onClick={() => location.reload()}>
            Try again
          </button>
        </Empty>
      ) : (
        <Empty>
          <span className="spinner" role="status" aria-label="Loading" />
        </Empty>
      )}
    </div>
  );
}

const ICONS = {
  file: "M6 3h8l4 4v14H6zM14 3v5h4",
  gear: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM10 2h4l.5 2.5 1.8.8 2.1-1.4 2.7 2.7-1.4 2.1.8 1.8L23 11v2l-2.5.5-.8 1.8 1.4 2.1-2.7 2.7-2.1-1.4-1.8.8L14 22h-4l-.5-2.5-1.8-.8-2.1 1.4-2.7-2.7 1.4-2.1-.8-1.8L1 13v-2l2.5-.5.8-1.8-1.4-2.1 2.7-2.7 2.1 1.4 1.8-.8L10 2Z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6",
  download: "M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3",
  upload: "M12 16V4m-4 4 4-4 4 4M4 17v3h16v-3",
  convert: "M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4",
  copy: "M8 8h12v12H8zM4 16V4h12",
  eye: "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  close: "M6 6l12 12M18 6 6 18",
  plus: "M12 5v14M5 12h14",
};
export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Save `value` as a pretty-printed JSON download. */
export function downloadJson(filename: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
