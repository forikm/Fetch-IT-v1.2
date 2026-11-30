import type { ComponentProps } from "react";

export function TricycleIcon(props: ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {/* Motorcycle handlebars, headlight and front fork */}
      <path d="M2 8h1.25l1.25 1h2l1.25-1H9M5.5 9v1.5m0 3v2.75" />
      <rect x="3.75" y="10.5" width="3.5" height="3" rx="1.25" />
      <circle cx="5.5" cy="18.5" r="2.25" />

      {/* Covered passenger sidecar */}
      <path d="M7.75 17h3m0-4 1.4-5.4A2.75 2.75 0 0 1 14.8 5.5h3.5a2.75 2.75 0 0 1 2.65 2.1L22 13H10.75v4.5a1 1 0 0 0 1 1h5.5M22 13v4" />
      <circle cx="19.5" cy="18.5" r="2.25" />
    </svg>
  );
}
