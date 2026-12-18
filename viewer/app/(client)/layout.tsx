export const instant = false;
import { Suspense, type ReactNode } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { Empty } from "@/components/client/Common";
import { fetchResponse } from "@/lib/api";

/** Signed-in pages: redirect to login or email verification first. Each page renders its own header. */
async function Guard({ children }: { children: ReactNode }) {
  const cookie = (await cookies()).toString();
  let response: Response;
  try {
    response = await fetchResponse(`${process.env.MRINTEROP_API_URL ?? "http://127.0.0.1:8787"}/api/auth/session`, {
      headers: { cookie },
      cache: "no-store",
    });
  } catch {
    return <Empty>MrInterop is unavailable. Try again shortly.</Empty>;
  }
  if (response.status === 401)
    redirect(`/login?next=${encodeURIComponent((await headers()).get("x-mrinterop-path") ?? "/projects")}`);
  if (!response.ok) return <Empty>MrInterop is unavailable. Try again shortly.</Empty>;
  const user = await response.json();
  if (!user.verified) redirect("/verify-email");
  return children;
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Empty><span className="spinner" role="status" aria-label="Loading" /></Empty>}>
      <Guard>{children}</Guard>
    </Suspense>
  );
}
