import type { Metadata } from "next";
import "./globals.css";
import "./scene.css";

export const metadata: Metadata = {
  title: { default: "MrInterop", template: "%s | MrInterop" },
  description: "Convert Revit and DWG models to glTF and IFC.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
