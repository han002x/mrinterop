import { useId } from "react";

// MrInterop lockup. The mark is a charcoal tile folded along the inner edge of
// a slanted A's right leg: the upper facet is lit, a soft shadow runs under the
// fold, and the right leg is tinted as the folded plane. The rim only shows in
// dark mode. Wordmark: custom geometric caps on a 100-unit cap height, slanted
// 10° to match the mark, bold MR / light INTEROP. Source SVGs and the glyph
// generator live in brand/.
export function Brand() {
  const id = useId();
  return (
    <span className="brand" role="img" aria-label="MrInterop">
      <svg className="brand-mark" viewBox="0 0 180 180" aria-hidden>
        <defs>
          <clipPath id={`${id}t`}>
            <rect width="180" height="180" rx="16" />
          </clipPath>
          <linearGradient id={`${id}s`} x1="90.0" y1="80.6" x2="69.5" y2="88.5" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#000" stopOpacity=".7" />
            <stop offset="1" stopColor="#000" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g clipPath={`url(#${id}t)`}>
          <rect width="180" height="180" fill="#1c1b1a" />
          <g transform="translate(90 90) skewX(-10) translate(-90 -90)">
            <path d="M-53.9 -292.7L233.9 453.8L633.9 153.8L346.1 -392.7z" fill="#3a3835" />
            <path d="M-53.9 -292.7L233.9 453.8L196.5 468.2L-91.2 -278.3z" fill={`url(#${id}s)`} />
            <path d="M40.0 138.0L77.0 42.0L103.0 42.0L140.0 138.0L112.1 138.0L104.5 118.2L75.5 118.2L67.9 138.0zM90.0 80.6L96.1 96.4L83.9 96.4z" fill="#fff" fillRule="evenodd" />
            <path d="M90.0 42.0L103.0 42.0L140.0 138.0L112.1 138.0L90.0 80.6z" fill="#bdb9b3" />
          </g>
        </g>
        <rect className="rim" x="1.5" y="1.5" width="177" height="177" rx="14.5" fill="none" stroke="#fff" strokeOpacity=".2" strokeWidth="6" />
      </svg>
      <svg className="brand-word" viewBox="0 0 803 100" fill="currentColor" aria-hidden>
        <g transform="translate(18 0) skewX(-10)"><g transform="translate(0 0)"><path d="M0 0H22L52 73.17L82 0H104V100H82V53.66L63 100H41L22 53.66V100H0z" /><path d="M0 0H22V53.66zM104 0H82V53.66z" className="fold" /></g><g transform="translate(116 0)"><path d="M11 100V11H46.4A20.6 20.6 0 0 1 46.4 52.2H11" fill="none" stroke="currentColor" strokeWidth="22" /><path d="M39.8 41.2H63.14L84 100H60.66z" /></g><g transform="translate(212 0)"><rect width="13" height="100" /></g><g transform="translate(237 0)"><path d="M0 0H13L71 81.69V0H84V100H71L13 18.31V100H0z" /><path d="M0 0H13V18.31zM84 100H71V81.69z" className="fold" /></g><g transform="translate(328 0)"><path d="M0 0H80V13H46.5V100H33.5V13H0z" /></g><g transform="translate(415 0)"><path d="M0 0H70V13H13V43.5H62V56.5H13V87H70V100H0z" /></g><g transform="translate(497 0)"><path d="M6.5 100V6.5H49.1A22.4 22.4 0 0 1 49.1 51.3H6.5" fill="none" stroke="currentColor" strokeWidth="13" /><path d="M45.2 44.8H59.43L84 100H69.77z" /></g><g transform="translate(593 0)"><circle cx="50" cy="50" r="43.5" fill="none" stroke="currentColor" strokeWidth="13" /></g><g transform="translate(705 0)"><path d="M6.5 100V6.5H51.1A22.4 22.4 0 0 1 51.1 51.3H6.5" fill="none" stroke="currentColor" strokeWidth="13" /></g></g>
      </svg>
    </span>
  );
}
