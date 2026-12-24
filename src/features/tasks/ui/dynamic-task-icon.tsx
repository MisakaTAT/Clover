import '@/features/tasks/ui/dynamic-task-icon.css'

export function DynamicTaskIcon({ running }: { running: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={running ? 'task-list-running' : undefined}
    >
      <path d="M2 5l2 2 3-4m4 2h10" />
      <path d="M2 12l2 2 3-4m4 2h10" />
      <path d="M2 19l2 2 3-4m4 2h10" />
    </svg>
  )
}
