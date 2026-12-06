/** Constellate mark: five linked stars (same mark as the local Scoring bench). */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 26 26" className={className} aria-hidden="true">
      <path d="M4 18 L10 7 L17 12 L22 4" fill="none" stroke="#c7cfe2" strokeWidth="1.5" />
      <path d="M10 7 L13 21" fill="none" stroke="#c7cfe2" strokeWidth="1.5" />
      <circle cx="4" cy="18" r="2.4" fill="#4f46e5" />
      <circle cx="10" cy="7" r="2.4" fill="#0f1b3d" />
      <circle cx="17" cy="12" r="2.4" fill="#0d9488" />
      <circle cx="22" cy="4" r="2.4" fill="#0f1b3d" />
      <circle cx="13" cy="21" r="2.4" fill="#4f46e5" />
    </svg>
  )
}
