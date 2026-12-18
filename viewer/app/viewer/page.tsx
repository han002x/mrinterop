import { Suspense } from "react";
import Viewer from "@/components/client/Viewer";

/** Only same-origin API models open by URL; anything else opens from the user's own files. */
async function ViewerPage({ searchParams }: { searchParams: Promise<{ url?: string }> }) {
  const { url } = await searchParams;
  return <Viewer url={typeof url === "string" && url.startsWith("/api/") && !url.startsWith("//") ? url : undefined} />;
}

export default function Page(props: { searchParams: Promise<{ url?: string }> }) {
  return (
    <Suspense>
      <ViewerPage {...props} />
    </Suspense>
  );
}
