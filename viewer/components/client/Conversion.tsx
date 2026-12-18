"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { projectApi, projectHref, kinds, dateLabel, request, type Project, type Conversion } from "@/lib/projects";
import { formatBytes } from "@/lib/format";
import { useResource, Loading, Alert, Empty, Header, Icon, Status, downloadJson, message } from "./Common";
import Inspector from "./Inspector";

export default function ConversionPage({ projectId, id }: { projectId: string; id: string }) {
  const { data: run, error } = useResource<Conversion>(`${projectApi(projectId)}/conversions/${id}`, true);
  const { data: p } = useResource<Project>(projectApi(projectId));
  const [failure, setFailure] = useState("");
  const [retrying, setRetrying] = useState(false);
  const router = useRouter();
  if (!run) return <Loading error={error} />;
  const file = p?.files.find((f) => f.id === run.fileId);
  const url = run.status === "succeeded" ? run.result?.url : undefined;
  const ifc = run.kind === "rvt-ifc";
  const retry = async () => {
    setRetrying(true);
    try {
      const next = await request<Conversion>(`${projectApi(projectId)}/conversions/${id}/retry`, {});
      router.push(`${projectHref(projectId)}/convert/${next.id}`);
    } catch (e) {
      setFailure(message(e));
      setRetrying(false);
    }
  };
  return (
    <div className="page app">
      <Header
        nav="account"
        crumbs={[
          { href: "/projects", label: "Projects" },
          { href: projectHref(projectId), label: p?.name ?? "Project" },
        ]}
        title={run.sourceName}
        actions={
          url ? (
            <>
              {!ifc && (
                <a className="btn" href={`/viewer?${new URLSearchParams({ url })}`} target="_blank" rel="noopener noreferrer">
                  <Icon name="eye" />
                  Open in viewer
                </a>
              )}
              <a className="btn btn-primary" href={url} download>
                <Icon name="download" />
                Download {ifc ? "IFC" : "GLB"}
              </a>
            </>
          ) : (
            <Status value={run.status} />
          )
        }
      />
      <div className="meta">
        <span>{kinds[run.kind]}</span>
        <span>
          {run.configuration.name}
          {run.configuration.revision ? ` · revision ${run.configuration.revision}` : ""}
        </span>
        {run.result && <span>{formatBytes(run.result.bytes)}</span>}
        <span>{dateLabel(run.createdAt)}</span>
        <button className="link" onClick={() => downloadJson(`mrinterop-mapping-${run.id}.json`, run.mapping)}>
          Mapping JSON
        </button>
      </div>
      {(error || failure) && <Alert message={error || failure} />}
      {run.status === "queued" || run.status === "running" ? (
        <Empty>
          <span className="spinner" aria-hidden />
          {run.status === "queued" ? "Queued" : "Converting…"}
        </Empty>
      ) : run.status === "failed" ? (
        <Empty>
          <Alert message={run.error ?? "Conversion failed."} />
          <button className="btn btn-primary" disabled={retrying} onClick={retry}>
            Retry
          </button>
        </Empty>
      ) : file ? (
        <Inspector projectId={projectId} file={file} run={run} />
      ) : (
        !p && (
          <Empty>
            <span className="spinner" role="status" aria-label="Loading" />
          </Empty>
        )
      )}
    </div>
  );
}
