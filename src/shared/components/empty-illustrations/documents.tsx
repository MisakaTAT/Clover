import { blue, ice, lilac, paper, violet, white } from '@/shared/components/empty-illustrations/colors'
import { Spark } from '@/shared/components/empty-illustrations/pieces'

export function SearchResults() {
  return (
    <>
      <g transform="rotate(-6 130 56)">
        {[0, 1, 2].map((i) => (
          <g key={i} transform={`translate(80 ${19 + i * 27})`} stroke={i === 1 ? blue : violet}>
            <rect width="108" height="20" rx="5" fill={i === 1 ? ice : paper} />
            <circle cx="12" cy="10" r="3" />
            <path d="M23 10h24m7 0h6" opacity=".7" />
          </g>
        ))}
      </g>
      <path d="m188 70 25 25" strokeWidth="10" />
      <path d="m194 76 4 4" stroke={ice} strokeLinecap="butt" strokeWidth="10" />
      <circle cx="169" cy="51" r="28" strokeWidth="4" fill={ice} />
      <path d="M151 48q2-12 14-15" strokeWidth="3" opacity=".6" />
      <path d="M161 51h16" stroke={violet} strokeWidth="3" />
      <Spark x={57} y={49} />
      <Spark x={226} y={36} color={blue} />
    </>
  )
}

export function Folder() {
  return (
    <>
      <path d="M52 92h184" opacity=".25" />
      <path d="M94 83V36q0-6 6-6h26l10 10h51q6 0 6 6v38Z" fill={lilac} stroke={violet} />
      <g transform="rotate(10 152 52)">
        <rect x="124" y="16" width="57" height="55" rx="5" fill={paper} />
        <path d="M134 28h36m-36 9h23" />
      </g>
      <path d="M93 92 85 56q-1-5 5-5h107q6 0 5 5l-8 36Z" fill={blue} />
      <path d="M132 63h22" stroke={white} strokeWidth="3" />
      <Spark x={63} y={52} />
      <Spark x={218} y={35} color={blue} />
    </>
  )
}

export function CodeFile() {
  return (
    <>
      <path d="M55 45h35m-21 13h23m-49 13h35m119-28h38m-28 14h32m-44 14h27" strokeDasharray="5 6" opacity=".55" />
      <path d="M108 17h52l20 20v58h-72Z" fill={paper} />
      <path d="M160 17v20h20" fill={ice} />
      <path d="m132 50-10 10 10 10m24-20 10 10-10 10m-8-25-8 30" stroke={violet} strokeWidth="3" />
      <Spark x={79} y={22} />
      <Spark x={208} y={90} color={blue} />
    </>
  )
}

export function SecurityReport() {
  return (
    <>
      <rect x="96" y="15" width="78" height="81" rx="7" fill={paper} />
      <path d="M107 29h32m-32 14h54m-54 12h34m-34 12h34m-34 12h21" />
      <path d="M181 33q13 9 29 11v18q0 19-29 35-29-16-29-35V44q16-2 29-11Z" fill={lilac} stroke={violet} />
      <path d="m168 63 9 9 17-20" strokeWidth="4" />
      <Spark x={72} y={39} />
      <Spark x={226} y={68} color={blue} />
    </>
  )
}
