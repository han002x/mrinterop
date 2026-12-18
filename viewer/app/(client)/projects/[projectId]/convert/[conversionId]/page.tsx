export const instant = false;
import { Suspense } from "react";
import Content from "@/components/client/Conversion";

async function Details({ params }: PageProps<"/projects/[projectId]/convert/[conversionId]">) {
  const { projectId, conversionId } = await params;
  return <Content key={projectId} projectId={projectId} id={conversionId} />;
}

export default function Page(props: PageProps<"/projects/[projectId]/convert/[conversionId]">) {
  return (
    <Suspense>
      <Details {...props} />
    </Suspense>
  );
}
