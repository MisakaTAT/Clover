export function ImageLayers() {
  return (
    <g fill="currentColor">
      <path d="M0-22 23-11 0 0-23-11Z" />
      <path d="M-23-3 0 8 23-3V1L0 12-23 1Z" opacity=".5" />
      <path d="M-23 8 0 19 23 8v4L0 23-23 12Z" opacity=".25" />
    </g>
  )
}

export function Clock() {
  return (
    <g>
      <circle r="17" fill="currentColor" />
      <path d="M0-9V0l6 4" stroke="var(--primary-foreground)" />
    </g>
  )
}
