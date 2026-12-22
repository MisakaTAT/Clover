import { blue, ice, lilac, paper, violet, white } from '@/shared/components/empty-illustrations/colors'
import { Cube, Spark } from '@/shared/components/empty-illustrations/pieces'

export function Containers() {
  return (
    <>
      <path d="M30 91h228M58 14h172" opacity=".25" />
      <path d="M135 14v10l-40 21m58-31v10l40 21" stroke={violet} />
      <rect x="121" y="10" width="46" height="12" rx="3" fill={lilac} stroke={violet} />
      <path d="M130 15h6m16 0h6" stroke={violet} />
      <rect x="85" y="43" width="118" height="46" rx="4" fill={blue} />
      <path d="M91 48h106M91 84h106" stroke={ice} opacity=".65" />
      <path d="M95 54v24m9-24v24m9-24v24m9-24v24m9-24v24m9-24v24m9-24v24m9-24v24" stroke={white} />
      <rect x="167" y="54" width="25" height="13" rx="2" fill={white} stroke="none" />
      <path d="M172 58h14m-14 5h7" strokeWidth="1.5" />
      <path d="M46 74h23m-13-9h13m150 11h20m-20-10h9" opacity=".5" />
      <Spark x={224} y={40} />
      <Spark x={65} y={41} color={blue} />
    </>
  )
}

export function Images() {
  return (
    <>
      <path d="M40 58h47m114 0h47" strokeDasharray="3 6" opacity=".45" />
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(144 ${73 - 19 * i})`} stroke={i === 1 ? violet : blue}>
          <path d="M-48 0V7L0 28 48 7V0Z" fill={i === 1 ? violet : blue} />
          <path d="M-48 0 0-21 48 0 0 21Z" fill={i === 2 ? ice : i === 1 ? lilac : paper} />
        </g>
      ))}
      <path d="m126 35 18-8 18 8-18 8Z" fill={blue} />
      <g transform="translate(197 67) rotate(-27)" stroke={violet}>
        <path d="M-19 0-8-11H15Q19-11 19-7V7Q19 11 15 11H-8Z" fill={paper} />
        <circle cx="-7" r="3" fill={lilac} />
      </g>
      <Spark x={82} y={34} />
      <Spark x={211} y={28} color={blue} />
      <circle cx="64" cy="75" r="4" stroke={violet} fill={lilac} />
    </>
  )
}

export function Stacks() {
  return (
    <>
      <path
        d="M37 53H79Q87 53 87 45V29Q87 21 95 21H128M251 59H209Q201 59 201 67V83Q201 91 193 91H160"
        opacity=".55"
        strokeDasharray="4 5"
      />
      <Cube x={63} y={54} color={violet} />
      <Cube x={225} y={58} />
      <rect x="134" y="17" width="62" height="56" rx="6" fill={lilac} stroke={violet} />
      <path d="M134 29h62" stroke={violet} />
      <rect x="114" y="33" width="62" height="56" rx="6" fill={ice} />
      <path d="M114 45h62" />
      <rect x="94" y="49" width="62" height="47" rx="6" fill={paper} />
      <path d="M94 61h62" />
      <path d="M100 55h1m5 0h1m13-16h1m5 0h1m13-16h1m5 0h1" strokeWidth="3" />
      <path d="m116 72-7 6 7 6m18-12 7 6-7 6m-6-8-6 16" stroke={violet} strokeWidth="2.5" />
      <Spark x={214} y={22} />
      <Spark x={80} y={85} color={blue} />
    </>
  )
}

export function Volumes() {
  return (
    <>
      <path
        d="M37 56h35q10 0 10 10v10q0 8 8 8h38M160 28h40q9 0 9 9v11q0 8 8 8h34"
        strokeDasharray="4 5"
        opacity=".65"
      />
      <g transform="translate(57 27) rotate(-12)" stroke={violet}>
        <path d="M0 0h16l8 8v24H0Z" fill={paper} />
        <path d="M16 0v8h8M6 15h12M6 21h7" />
      </g>
      {[2, 1, 0].map((i) => (
        <g key={i} transform={`translate(144 ${29 + 21 * i})`}>
          <path d="M-36 0v16a36 11 0 0 0 72 0V0" fill={i === 1 ? blue : ice} />
          <ellipse rx="36" ry="11" fill={paper} />
          <path d="M-26 13v3m6-2v3m6-2v3" stroke={i === 1 ? white : blue} />
          <circle cx="24" cy="15" r="2.5" stroke="none" fill={i === 1 ? white : violet} />
        </g>
      ))}
      <path d="M203 74h16l5 5h14v16h-35Z" stroke={violet} fill={lilac} />
      <Spark x={85} y={18} color={blue} />
      <Spark x={231} y={30} />
    </>
  )
}

export function Networks() {
  return (
    <>
      <ellipse cx="144" cy="56" rx="99" ry="38" strokeDasharray="3 6" opacity=".35" />
      <path d="M67 33 144 56 217 82M67 81 144 56 217 31M144 18v76" stroke={violet} />
      {[18, 94].map((y) => (
        <circle key={y} cx="144" cy={y} r="6" fill={lilac} stroke={violet} />
      ))}
      {[67, 221].map((x) => (
        <g key={x}>
          <Cube x={x} y={32} color={x === 67 ? blue : violet} />
          <Cube x={x} y={80} color={x === 67 ? violet : blue} />
        </g>
      ))}
      <rect x="115" y="42" width="58" height="28" rx="8" fill={blue} />
      <path d="M125 56h6m6 0h6m6 0h6" stroke={white} strokeWidth="5" strokeLinecap="butt" />
      <circle cx="164" cy="56" r="2" fill={white} stroke="none" />
    </>
  )
}

export function Topology() {
  return (
    <>
      <path d="M144 41v28M72 70V60q0-6 6-6h132q6 0 6 6v10" />
      <rect x="114" y="13" width="60" height="28" rx="8" fill={blue} />
      <path d="M125 22h13m-13 9h38m-15-9h15" stroke={white} />
      {[72, 144, 216].map((x, i) => (
        <g key={x} transform={`translate(${x} 69)`} stroke={i === 1 ? blue : violet}>
          <rect x="-26" width="52" height="28" rx="7" fill={i === 1 ? ice : lilac} />
          <circle cx="-13" cy="14" r="4" fill={paper} />
          <path d="M-3 11h19M-3 17h13" />
        </g>
      ))}
      <circle cx="144" cy="54" r="4" fill={paper} />
      <path d="M106 27H80M182 27h26" opacity=".45" strokeDasharray="3 6" />
      <Spark x={59} y={36} />
      <Spark x={227} y={28} color={blue} />
    </>
  )
}

export function Events() {
  return (
    <>
      <path d="M39 56h210M53 30h182M53 82h182" strokeDasharray="2 6" opacity=".26" />
      <path d="M55 55h32l9-18 13 37 16-55 19 75 14-53 11 24 7-10h57" strokeWidth="3" />
      <g stroke={violet}>
        <circle cx="55" cy="55" r="5" fill={paper} />
        <circle cx="233" cy="55" r="5" fill={lilac} />
        <circle cx="233" cy="55" r="12" opacity=".5" />
        <path d="M233 35a20 20 0 0 1 0 40" opacity=".45" />
        <path d="M68 76v16m6-12v8m6-12v16M175 22v7m6-12v17m6-13v9" />
      </g>
    </>
  )
}

export function Templates() {
  return (
    <>
      <g transform="rotate(-13 105 64)" stroke={violet}>
        <rect x="60" y="30" width="60" height="59" rx="8" fill={lilac} />
        <path d="M70 42h30M70 52h22M70 78h28" />
        <circle cx="77" cy="65" r="5" fill={paper} />
      </g>
      <g transform="rotate(13 183 64)" stroke={violet}>
        <rect x="168" y="30" width="60" height="59" rx="8" fill={lilac} />
        <path d="M187 78h31M194 68V55m9 13V44m9 24V51" strokeWidth="3" />
      </g>
      <rect x="103" y="14" width="82" height="81" rx="10" fill={paper} />
      <rect x="114" y="25" width="60" height="14" rx="3" fill={blue} />
      <rect x="114" y="48" width="25" height="35" rx="4" fill={ice} />
      <path d="M148 51h24m-24 9h17m-17 10h24m-24 9h12" />
      <Spark x={57} y={25} />
      <Spark x={232} y={22} color={blue} />
    </>
  )
}
