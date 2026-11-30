import type { ComponentProps } from "react";

export function MotorcycleIcon(props: ComponentProps<"svg">) {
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
      <circle cx="5" cy="17.5" r="2.75" />
      <circle cx="19" cy="17.5" r="2.75" />
      <path d="M7.75 17.5h6l3.25-5.75-1.75-2.5h-2.5l-2.5 2.5-2.5-1.25h-3.5l1.25 2.75 2.25 1" />
      <path d="M13.75 6.25h2l.85 3.25h2.15l1.25 2.25h-3L19 17.5" />
    </svg>
  );
}
