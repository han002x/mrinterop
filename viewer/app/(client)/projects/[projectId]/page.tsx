export const instant = false;
import { Suspense } from "react";
import Content from "@/components/client/Project";

async function Details({ params }: PageProps<"/projects/[projectId]">) {
  const { projectId } = await params;
  return <Content key={projectId} id={projectId} />;
}

export default function Page(props: PageProps<"/projects/[projectId]">) {
  return (
    <Suspense>
      <Details {...props} />
    </Suspense>
  );
}
