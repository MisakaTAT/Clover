import { Clock } from '@/shared/components/empty-illustrations/pieces'

export function GitBranches() {
  return (
    <>
      <path d="M-18-23v47" strokeWidth="5" />
      <path d="M-18 20C-18-7 20 10 20-15" strokeWidth="5" />
      <circle cx="-18" cy="-24" r="9" fill="currentColor" />
      <circle cx="-18" cy="24" r="9" fill="currentColor" />
      <circle cx="20" cy="-17" r="9" fill="var(--card)" strokeWidth="5" />
    </>
  )
}

export function Environments() {
  return (
    <>
      <path d="M0 21v8m-15 0h30" stroke="var(--muted-foreground)" strokeOpacity=".6" strokeWidth="5" />
      <rect x="-34" y="-28" width="68" height="46" rx="8" fill="currentColor" fillOpacity=".12" strokeWidth="4" />
      <path d="m-15-13 9 8-9 8M2 3h13" strokeWidth="4" />
    </>
  )
}

export function Registry() {
  return (
    <g stroke="none" fill="currentColor">
      <path d="M-32 31v-45L0-33l32 19v45Z" opacity=".18" />
      <path d="M-36-12-2-32q2-1 4 0l34 20" stroke="currentColor" strokeWidth="5" fill="none" />
      <rect x="-19" y="-8" width="38" height="14" rx="3" />
      <rect x="-19" y="11" width="38" height="14" rx="3" opacity=".6" />
      <path d="M-10-1h.1M-10 18h.1" stroke="var(--card)" strokeWidth="4" />
    </g>
  )
}

export function Schedule() {
  return (
    <>
      <rect x="-33" y="-27" width="58" height="54" rx="8" fill="currentColor" opacity=".18" />
      <path d="M-33-11v-8q0-8 8-8h42q8 0 8 8v8Z" fill="currentColor" />
      <path d="M-19-34v12m30-12v12" strokeWidth="5" />
      <path d="M-21 1h.1M-10 1h.1M-21 13h.1M-10 13h.1" strokeWidth="6" opacity=".6" />
      <g transform="translate(17 16)">
        <circle r="21" fill="var(--card)" stroke="none" />
        <Clock />
      </g>
    </>
  )
}

export function Alerts() {
  return (
    <>
      <path d="M-29 15c0-6 7-7 7-21a22 22 0 0 1 44 0c0 14 7 15 7 21Z" fill="currentColor" />
      <path d="M-10 22a10 10 0 0 0 20 0Z" fill="currentColor" opacity=".45" />
      <path d="M-26-29q-8 7-9 18m61-18q8 7 9 18" stroke="var(--muted-foreground)" strokeOpacity=".52" strokeWidth="4" />
    </>
  )
}

export function Forwarding() {
  return (
    <>
      <path d="M-34-22v44m68-44v44" stroke="var(--muted-foreground)" strokeOpacity=".5" strokeWidth="5" />
      <g strokeWidth="5">
        <path d="M-20-11h40L10-21m10 10L10-1" />
        <path d="M20 11h-40l10-10m-10 10 10 10" opacity=".5" />
      </g>
    </>
  )
}

export function Audit() {
  return (
    <>
      <path
        d="M-32-8a33 33 0 1 1 3 24M-34-24v16h11"
        stroke="var(--muted-foreground)"
        strokeOpacity=".55"
        strokeWidth="4"
      />
      <Clock />
    </>
  )
}

export function HostKeys() {
  return (
    <>
      <path d="M-5 5 26-26l7 7M17-17l10 10" strokeWidth="8" />
      <circle cx="-16" cy="16" r="15" fill="currentColor" fillOpacity=".16" strokeWidth="7" />
    </>
  )
}
