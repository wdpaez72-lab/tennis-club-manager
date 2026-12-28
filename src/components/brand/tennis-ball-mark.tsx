import { cn } from '@/lib/utils';

/** Brand mark: a stylised tennis ball (pure SVG, no external asset). */
export function TennisBallMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      role="img"
      aria-hidden="true"
      className={cn('size-9 shrink-0', className)}
    >
      <circle cx="24" cy="24" r="22" fill="#c7ef4f" />
      <path
        d="M9.5 12.5c7.5 4.5 11.5 11.8 11.5 22.5"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M38.5 12.5C31 17 27 24.3 27 35"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
