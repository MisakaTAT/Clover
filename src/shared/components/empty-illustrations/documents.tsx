import { ImageLayers } from '@/shared/components/empty-illustrations/pieces'

export function SearchResults() {
  return (
    <>
      <path d="M15 15 31 31" stroke="var(--muted-foreground)" strokeOpacity=".55" strokeWidth="9" />
      <circle cx="-6" cy="-6" r="25" fill="currentColor" fillOpacity=".08" strokeWidth="5" />
      <path d="M-16-6H4" strokeWidth="5" />
    </>
  )
}

export function Folder() {
  return (
    <g stroke="none" fill="currentColor">
      <path d="M-36 15v-33a7 7 0 0 1 7-7h18q3 0 5 2l6 6h29a7 7 0 0 1 7 7v25Z" opacity=".36" />
      <rect x="-28" y="-12" width="56" height="21" rx="4" fill="var(--card)" />
      <rect x="-36" y="-7" width="72" height="34" rx="7" />
      <path d="M-8 4H8" stroke="var(--primary-foreground)" />
    </g>
  )
}

export function CodeFile() {
  return (
    <>
      <path
        d="M-18-34H8l18 18v42a8 8 0 0 1-8 8h-36a8 8 0 0 1-8-8v-52a8 8 0 0 1 8-8Z"
        fill="currentColor"
        opacity=".16"
      />
      <path d="M8-34v12q0 6 6 6h12Z" fill="currentColor" opacity=".6" />
      <path d="m-11-2-8 8 8 8m22-16 8 8-8 8M3-6l-6 24" strokeWidth="4" />
    </>
  )
}

export function SecurityReport() {
  return (
    <>
      <path
        d="M-36-20v-8a8 8 0 0 1 8-8h8m40 0h8a8 8 0 0 1 8 8v8m0 40v8a8 8 0 0 1-8 8h-8m-40 0h-8a8 8 0 0 1-8-8v-8"
        stroke="var(--muted-foreground)"
        strokeOpacity=".55"
      />
      <ImageLayers />
    </>
  )
}
