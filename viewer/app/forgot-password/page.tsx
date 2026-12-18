import { Suspense } from "react";
import Auth from "@/components/client/Auth";
export default function Page() {
  return (
    <Suspense>
      <Auth mode="forgot-password" />
    </Suspense>
  );
}
