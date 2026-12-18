import Link from "next/link";
import { Header } from "@/components/client/Common";

export default function Landing() {
  return (
    <div className="page">
      <Header />
      <main className="landing">
        <div className="landing-copy">
          <h1>Convert Revit and DWG models to glTF and IFC.</h1>
          <div className="row">
            <Link className="btn btn-primary btn-lg" href="/signup">
              Get started
            </Link>
            <Link className="btn btn-lg" href="/viewer">
              Open a model
            </Link>
          </div>
        </div>
        <svg className="landing-art" viewBox="0 0 640 500" role="img" aria-label="Isometric building model">
          <defs>
            <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M32 0H0V32" fill="none" stroke="currentColor" strokeWidth=".4" />
            </pattern>
          </defs>
          <rect width="640" height="500" fill="url(#grid)" opacity=".2" />
          <g transform="translate(320 285)">
            <path d="M-245 10L-20-116L245 35L20 165Z" fill="var(--faint)" stroke="var(--line-strong)" />
            <g stroke="var(--line-strong)" strokeWidth="1.5">
              <path d="M-170 10V-145L-30-225L-30-70Z" fill="var(--side)" />
              <path d="M-30-225L105-147V8L-30-70Z" fill="var(--line)" />
              <path d="M-170-145L-35-68L105-147L-30-225Z" fill="var(--bg)" />
              <path d="M-170 10L-35 88L105 8L-30-70Z" fill="var(--bg)" />
              <path d="M-170-102L-35-25L105-104M-170-57L-35 20L105-59M-170-12L-35 65L105-14" fill="none" />
              <path d="M-35-68V88M-125-119V35M-80-93V61M12-95V61M59-120V34" fill="none" />
              <path d="M-55 100V-10L100-98L205-37V73L50 161Z" fill="var(--side)" />
              <path d="M-55-10L50 51L205-37L100-98Z" fill="var(--bg)" />
              <path d="M50 51V161L205 73V-37Z" fill="var(--line)" />
              <path d="M-55 27L50 88L205 0M-55 64L50 125L205 37M-20 10V120M15 31V140M100 22V133M152-7V103" fill="none" />
            </g>
          </g>
        </svg>
      </main>
    </div>
  );
}
