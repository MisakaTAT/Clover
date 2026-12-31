import { ImageLayers } from '@/shared/components/empty-illustrations/pieces'

export function Containers() {
  return (
    <>
      <path d="M-36-26h72m-72 52h72" stroke="var(--muted-foreground)" strokeOpacity=".55" strokeWidth="4" />
      <rect x="-34" y="-19" width="68" height="38" rx="4" fill="currentColor" stroke="none" />
      <path
        d="M-22-10v20m11-20v20M0-10v20m11-20v20m11-20v20"
        stroke="var(--primary-foreground)"
        strokeOpacity=".8"
        strokeWidth="4"
      />
    </>
  )
}

export function Images() {
  return (
    <g transform="scale(1.4)">
      <ImageLayers />
    </g>
  )
}

export function Stacks() {
  return (
    <g fill="currentColor" stroke="none">
      <rect x="-32" y="-30" width="64" height="17" rx="5" />
      <rect x="-32" y="-8.5" width="64" height="17" rx="5" opacity=".55" />
      <rect x="-32" y="13" width="64" height="17" rx="5" opacity=".28" />
      <path d="M-21-21.5h11M-21 0h11M-21 21.5h11" stroke="var(--card)" />
      <path d="M21-21.5h.1M21 0h.1M21 21.5h.1" stroke="var(--card)" strokeWidth="5" />
    </g>
  )
}

export function Volumes() {
  return (
    <g fill="currentColor" stroke="none">
      <ellipse cy="-22" rx="28" ry="11" />
      <path d="M-28-14c10 10 46 10 56 0V0c0 15-56 15-56 0Z" opacity=".55" />
      <path d="M-28 7c10 11 46 11 56 0v15c0 15-56 15-56 0Z" opacity=".28" />
    </g>
  )
}

export function Networks() {
  return (
    <>
      <path
        d="M0-12V17M-25 17v-5q0-6 6-6h38q6 0 6 6v5"
        strokeLinecap="butt"
        stroke="var(--muted-foreground)"
        strokeOpacity=".55"
        strokeWidth="4"
      />
      <rect x="-14" y="-32" width="28" height="21" rx="6" fill="currentColor" />
      {[-25, 0, 25].map((x) => (
        <rect key={x} x={x - 9} y="17" width="18" height="15" rx="4" fill="currentColor" stroke="none" opacity=".55" />
      ))}
    </>
  )
}

export function Topology() {
  return (
    <>
      <path
        d="M-25-21 0 0 24-23M-22 24 0 0 26 19"
        stroke="var(--muted-foreground)"
        strokeOpacity=".55"
        strokeWidth="4"
      />
      <circle r="12" fill="currentColor" />
      <g stroke="none">
        <circle cx="-25" cy="-21" r="9" fill="currentColor" />
        <circle cx="24" cy="-23" r="10" fill="color-mix(in srgb, currentColor 50%, var(--card))" />
        <circle cx="-22" cy="24" r="8.5" fill="color-mix(in srgb, currentColor 36%, var(--card))" />
        <circle cx="26" cy="19" r="8.5" fill="color-mix(in srgb, currentColor 72%, var(--card))" />
      </g>
    </>
  )
}

export function Events() {
  return (
    <>
      <circle r="35" fill="currentColor" stroke="none" opacity=".12" />
      <path d="M-26 2h10l7-18L1 17 10-9l6 11h10" strokeWidth="4.5" />
    </>
  )
}

export function Templates() {
  return (
    <g fill="currentColor" stroke="none">
      <rect x="-31" y="-31" width="28" height="28" rx="7" />
      <rect x="-31" y="3" width="28" height="28" rx="7" opacity=".34" />
      <rect x="3" y="3" width="28" height="28" rx="7" opacity=".6" />
      <path d="M7-17h20M17-27v20" stroke="var(--muted-foreground)" strokeOpacity=".7" strokeWidth="5" />
    </g>
  )
}
