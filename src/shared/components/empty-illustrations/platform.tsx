import { GitFork } from 'lucide-react'
import { blue, ice, lilac, paper, violet, white } from '@/shared/components/empty-illustrations/colors'
import { Cube, Rack, Spark } from '@/shared/components/empty-illustrations/pieces'

export function GitBranches() {
  return (
    <>
      <path d="M28 56H260" opacity=".25" />
      <path d="M64 56C100 56 87 20 121 20H164C200 20 188 56 224 56" />
      <path d="M64 56C100 56 87 92 121 92H164C200 92 188 56 224 56" stroke={violet} />
      <g fill={paper}>
        <circle cx="64" cy="56" r="5" />
        <circle cx="224" cy="56" r="5" />
        <circle cx="144" cy="20" r="4" />
        <circle cx="144" cy="92" r="4" stroke={violet} />
      </g>
      <rect x="120" y="32" width="48" height="48" rx="14" fill={blue} stroke="none" />
      <GitFork x="132" y="44" color={white} />
    </>
  )
}

export function Environments() {
  return (
    <g transform="translate(0 5)">
      <path d="M33 84H255" opacity=".22" />
      <path d="M95 37V26q0-8 8-8h31q8 0 8 8v24q0 8 8 8h23" stroke={violet} />
      <circle cx="142" cy="36" r="4" fill={paper} stroke={violet} />
      <rect x="56" y="34" width="70" height="43" rx="6" fill={ice} />
      <rect x="61" y="39" width="60" height="33" rx="3" fill={blue} stroke="none" />
      <path d="m74 49 7 6-7 6m12 0h11" stroke={white} strokeWidth="2.5" />
      <path d="M48 77H134Q133 84 125 84H57Q49 84 48 77Z" fill={paper} />
      <Rack x={169} y={25} />
      <Spark x={53} y={23} />
      <Spark x={247} y={53} color={blue} />
    </g>
  )
}

export function Registry() {
  return (
    <>
      <path d="M28 89H260" opacity=".2" />
      <path d="M96 89V26h96v63" strokeWidth="4" />
      <rect x="88" y="20" width="112" height="9" rx="3" fill={blue} />
      <rect x="91" y="55" width="106" height="5" rx="2" fill={ice} />
      <g fill={ice}>
        <rect x="105" y="36" width="33" height="19" rx="3" />
        <rect x="150" y="36" width="33" height="19" rx="3" />
        <rect x="105" y="68" width="33" height="20" rx="3" stroke={violet} fill={lilac} />
      </g>
      <path d="M118 41h7m38 0h7m-52 32h7" />
      <rect x="150" y="68" width="33" height="20" rx="3" stroke={violet} strokeDasharray="4 5" opacity=".6" />
      <Cube x={54} y={51} color={violet} />
      <Cube x={234} y={70} />
      <path d="M42 23H67Q79 23 79 35V44M74 39 79 44 84 39" stroke={violet} />
      <path d="M204 47h19q11 0 11-11V23m-5 5 5-5 5 5" />
      <Spark x={65} y={78} color={blue} />
      <Spark x={211} y={22} />
    </>
  )
}

export function Schedule() {
  return (
    <>
      <path d="M29 56H259" opacity=".28" />
      <path d="M44 56H108M180 56H244" strokeDasharray="3 6" />
      {[54, 86, 202, 234].map((x, i) => (
        <g key={x} transform={`translate(${x} 56)`}>
          <circle r={i % 2 ? 4 : 6} stroke={i % 2 ? blue : violet} fill={i % 2 ? paper : lilac} />
          <path d={i % 2 ? 'M0 12v9m-6 5h12' : 'M0 -14v-9m-6-5h12'} stroke={i % 2 ? blue : violet} opacity=".6" />
        </g>
      ))}
      <circle cx="144" cy="56" r="37" fill={ice} />
      <circle cx="144" cy="56" r="31" fill={paper} stroke="none" />
      <path d="M144 19a37 37 0 0 1 32 55" stroke={violet} strokeWidth="5" />
      {Array.from({ length: 12 }, (_, i) => (
        <path key={i} d="M144 29v4" transform={`rotate(${i * 30} 144 56)`} opacity={i % 3 ? '.4' : '1'} />
      ))}
      <path d="M144 39V56L158 65" strokeWidth="4" />
      <circle cx="144" cy="56" r="4" fill={violet} stroke="none" />
      <circle cx="154" cy="11" r="3" fill={paper} stroke={violet} />
      <path d="M104 74a44 44 0 0 0 27 24" opacity=".55" />
    </>
  )
}

export function Alerts() {
  return (
    <>
      <g stroke={violet}>
        <path d="M80 35Q63 55 80 75M71 29Q49 55 71 81M89 42Q78 55 89 68" />
        <circle cx="127" cy="80" r="9" fill={lilac} />
      </g>
      <path d="M121 30v-5a6 6 0 0 1 12 0v5" />
      <path d="M98 75c11-11 5-21 10-34a21 21 0 0 1 38 0c5 13-1 23 10 34q3 6-4 6h-50q-7 0-4-6Z" fill={blue} />
      <path d="M113 57q0-15 10-20m-13 35h34" stroke={white} opacity=".9" />
      {[0, 1].map((i) => (
        <g key={i} transform={`translate(${163 + i * 12} ${24 + i * 36})`} stroke={i ? blue : violet}>
          <rect width="61" height="26" rx="7" fill={paper} />
          <circle cx="12" cy="13" r="4" fill={i ? ice : lilac} />
          <path d="M24 10h27m-27 6h15" />
        </g>
      ))}
      <Spark x={240} y={40} />
      <Spark x={97} y={22} color={blue} />
    </>
  )
}

export function Forwarding() {
  return (
    <>
      <path d="M24 86h240" opacity=".2" />
      <rect x="34" y="40" width="54" height="38" rx="5" fill={ice} />
      <path d="M49 86h24m-12-8v8M42 70h38" />
      <circle cx="61" cy="56" r="6" fill={blue} />
      <path d="M113 36C134 36 134 76 113 76S92 36 113 36M175 36C196 36 196 76 175 76S154 36 175 36" opacity=".35" />
      <g strokeWidth="3">
        <path d="M96 47h91m-8-8 8 8-8 8" />
        <path d="M189 66H98m8-8-8 8 8 8" stroke={violet} />
      </g>
      <path d="M114 36h60m-60 40h60" strokeDasharray="4 6" opacity=".4" />
      <Rack x={199} y={27} />
      <Spark x={59} y={25} />
    </>
  )
}

export function Audit() {
  return (
    <>
      <path d="M45 32h41m-25 19h25M47 70h39" strokeDasharray="2 6" opacity=".6" />
      <g transform="rotate(-10 137 54)">
        <rect x="94" y="22" width="73" height="72" rx="7" fill={lilac} stroke={violet} />
      </g>
      <rect x="111" y="16" width="72" height="80" rx="7" fill={paper} />
      <path d="M123 29h35" strokeWidth="4" />
      {[44, 62, 80].map((y, i) => (
        <g key={y} transform={`translate(123 ${y})`}>
          <circle r="3" fill={i === 1 ? lilac : ice} stroke={i === 1 ? violet : blue} />
          <path d="M10 0h17M33 0h8" opacity=".65" />
        </g>
      ))}
      <circle cx="188" cy="70" r="23" fill={blue} />
      <path d="M188 56v14l10 6" stroke={white} strokeWidth="3" />
      <path d="M210 47h21m-9 15h23" stroke={violet} opacity=".65" />
      <Spark x={207} y={27} />
    </>
  )
}

export function HostKeys() {
  return (
    <>
      <path d="M39 57h210" opacity=".3" strokeDasharray="4 6" />
      <path d="M144 13q14 10 34 12v27q0 28-34 46-34-18-34-46V25q20-2 34-12Z" fill={ice} />
      <path
        d="M123 50a21 21 0 0 1 42 0v6m-38 10q3-5 3-16a14 14 0 0 1 28 0q0 12-4 21m-22 2q5-10 5-23a7 7 0 0 1 14 0q0 18-7 32m0-32q0 15-6 27"
        strokeWidth="2.5"
      />
      <path d="M69 35h-9v42h9m150 0h9V35h-9" opacity=".5" />
      <path d="M82 44V33h11M82 68v11h11m102-46h11v11m0 24v11h-11" stroke={violet} strokeWidth="3" />
      <path d="M75 56h138" stroke={violet} />
    </>
  )
}
