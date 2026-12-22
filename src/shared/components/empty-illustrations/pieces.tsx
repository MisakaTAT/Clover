import { blue, ice, lilac, paper, violet, white } from '@/shared/components/empty-illustrations/colors'

export function Spark({ x, y, color = violet }: { x: number; y: number; color?: string }) {
  return <path transform={`translate(${x} ${y})`} d="M0 -4V4M-4 0H4" stroke={color} />
}

export function Rack({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {[0, 21, 42].map((dy) => (
        <g key={dy} transform={`translate(0 ${dy})`}>
          <rect width="64" height="17" rx="5" fill={dy ? ice : blue} />
          <circle cx="9" cy="8.5" r="2" stroke="none" fill={dy ? violet : white} />
          <path d="M17 8.5h9m19-2v4m5-4v4m5-4v4" stroke={dy ? blue : white} />
        </g>
      ))}
    </g>
  )
}

export function Cube({ x, y, color = blue }: { x: number; y: number; color?: string }) {
  return (
    <g transform={`translate(${x} ${y})`} stroke={color}>
      <path d="M0 -16 16 -8V9L0 17 -16 9V-8Z" fill={color === blue ? ice : lilac} />
      <path d="M0 0 16 -8V9L0 17Z" fill={color} />
      <path d="M-16 -8 0 0 16 -8 0 -16Z" fill={paper} />
      <path d="M-8 -12 8 -4" />
    </g>
  )
}
