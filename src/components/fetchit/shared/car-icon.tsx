import type { ComponentProps } from "react";

export function CarIcon(props: ComponentProps<"svg">) {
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
      <circle cx="6" cy="17.75" r="2.25" />
      <circle cx="18" cy="17.75" r="2.25" />
      <path d="M3.75 17.75h-1.5v-4.1a2 2 0 0 1 1.7-1.98L6 11.35l2.25-3.2A2 2 0 0 1 9.9 7.3h4.75a2 2 0 0 1 1.65.87l2.2 3.18 1.65.35a2 2 0 0 1 1.6 1.96v4.09h-1.5m-12 0h7.5" />
      <path d="M6 11.35h12.5m-6-4.05v4.05" />
    </svg>
  );
}
