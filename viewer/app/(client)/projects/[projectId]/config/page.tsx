export const instant = false;
import { Suspense } from "react";
import Content from "@/components/client/Configurations";

async function Details({ params }: PageProps<"/projects/[projectId]/config">) {
  const { projectId } = await params;
  return <Content key={projectId} id={projectId} />;
}

export default function Page(props: PageProps<"/projects/[projectId]/config">) {
  return (
    <Suspense>
      <Details {...props} />
    </Suspense>
  );
}
