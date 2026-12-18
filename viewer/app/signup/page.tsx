import { Suspense } from "react";
import Auth from "@/components/client/Auth";
export default function Page() {
  return (
    <Suspense>
      <Auth mode="signup" />
    </Suspense>
  );
}
