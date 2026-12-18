"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { dateLabel, projectHref, request, NEW_PROJECT_NAME, type Project } from "@/lib/projects";
import { Alert, Empty, Header, Loading, message, useResource } from "./Common";

const SEARCH_ABOVE = 6;

export default function Projects() {
  const { data, error } = useResource<{ projects: Project[] }>("/api/projects");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const router = useRouter();
  if (!data) return <Loading error={error} />;
  const items = data.projects.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()));
  // Like a new note: create it now, name it on its page.
  const create = async () => {
    setBusy(true);
    setFailure("");
    try {
      const p = await request<Project>("/api/projects", { name: NEW_PROJECT_NAME });
      router.push(projectHref(p.id));
    } catch (e) {
      setFailure(message(e));
      setBusy(false);
    }
  };
  return (
    <div className="page">
      <Header
        nav="account"
        title="Projects"
        actions={
          <button className="btn btn-primary" disabled={busy} onClick={create}>
            New project
          </button>
        }
      />
      <main className="sheet">
        {(error || failure) && <Alert message={error || failure} />}
        {data.projects.length > SEARCH_ABOVE && (
          <input
            className="input"
            type="search"
            aria-label="Search projects"
            placeholder="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        {items.length ? (
          <ul className="list">
            {items.map((p) => (
              <li key={p.id}>
                <Link href={projectHref(p.id)} className="list-item">
                  <span className="grow">{p.name}</span>
                  <span className="muted">{dateLabel(p.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>{search ? "No matching projects" : "No projects"}</Empty>
        )}
      </main>
    </div>
  );
}
