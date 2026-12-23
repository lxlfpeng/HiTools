const icons = {
  terminal: <path d="m6.4 9 3.4 3-3.4 3m6.1.1h4.6" />,
  screenshot: (
    <>
      <circle cx="8.4" cy="8.6" r="1.32" stroke="none" fill="currentColor" />
      <path d="m5.8 15.6 3.6-3.5 2.65 2.55 3.65-4 2.6 2.8" />
    </>
  ),
  record: <circle cx="12" cy="12" r="3.85" />,
  history: <path d="M9.5 8 16 12l-6.5 4Z" />
}

export function OverviewIcon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="4" width="20" height="16" rx="3.5" />
      {icons[name]}
    </svg>
  )
}
