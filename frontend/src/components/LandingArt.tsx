// The picture on the landing page: a board in use, with sticky notes, pen, highlighter and
// text, and two people on it. One of them is drawing a circle. Drawn in page proportions
// (1100 × 850) with the app's own colors; still when the browser asks for less motion.

import { useId, useState, type ReactNode } from 'react'

const INK = '#2A2118'
const STICKY = { lemon: '#FFE066', mint: '#5DD0A8', bubblegum: '#F08AB8' }
const PEN = { tomato: '#F25B3A', mango: '#FFB23F', sky: '#4FB3E8', highlight: '#F8E16C' }

/** The circle being drawn around the middle note, from its lower right: it ends a little
 * past where it began, where the cursor rests with its name tag in the clear. */
const CIRCLE = 'M262,200 C236,220 182,218 160,196 C136,172 140,118 166,96 C190,76 240,74 262,92 C292,112 292,182 250,212'
const CIRCLE_END = [250, 212] as const
const DRAW_SECONDS = 7
const SUN = [390, 280] as const

const prefersStill = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function LandingArt() {
  const [still] = useState(prefersStill)
  const shadow = `gb-art-shadow-${useId().replace(/[^\w-]/g, '')}`

  return (
    <svg
      className="gb-landing-art-svg" viewBox="0 0 440 340" role="img"
      aria-label="A board with sticky notes and drawings, and two people working on it together"
    >
      <defs>
        <filter id={shadow} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#1F1D1A" floodOpacity="0.16" />
        </filter>
      </defs>

      {/* A title typed with the text tool, highlighted. */}
      <path d="M26,46 L234,46" stroke={PEN.highlight} strokeWidth="13" strokeLinecap="round" opacity="0.6" />
      <text x="28" y="52" fontSize="21" fontWeight="800" fill={INK}>Science fair ideas</text>

      <Note x={40} y={92} rot={-4} color={STICKY.lemon} lines={['Baking soda', 'volcano']} shadow={shadow} />
      <Note x={170} y={100} rot={2} color={STICKY.mint} lines={['Which plant', 'grows', 'fastest?']} shadow={shadow} />
      <Note x={304} y={88} rot={-2} color={STICKY.bubblegum} lines={['Paper', 'bridges']} shadow={shadow} />

      {/* An arrow drawn with the pen, to a note typed underneath. */}
      <g fill="none" stroke={PEN.sky} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M84,194 C78,232 96,258 128,266" />
        <path d="M116,256 L128,266 L115,275" />
      </g>
      <text x="138" y="273" fontSize="17" fontWeight="700" fill={INK}>Pick one by Friday!</text>

      {/* A sun doodled in the corner. */}
      <g fill="none" stroke={PEN.mango} strokeWidth="3" strokeLinecap="round">
        <circle cx={SUN[0]} cy={SUN[1]} r="17" />
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i * Math.PI) / 4
          const x = (r: number) => (SUN[0] + r * Math.cos(a)).toFixed(1)
          const y = (r: number) => (SUN[1] + r * Math.sin(a)).toFixed(1)
          return <path key={i} d={`M${x(25)},${y(25)} L${x(34)},${y(34)}`} />
        })}
      </g>

      {/* Someone circling the middle note right now. */}
      <path
        d={CIRCLE} pathLength={1} fill="none" stroke={PEN.tomato} strokeWidth="3.5"
        strokeLinecap="round" strokeLinejoin="round" strokeDasharray="1" strokeDashoffset="0"
      >
        {!still && (
          <>
            <animate attributeName="stroke-dashoffset" values="1;0;0" keyTimes="0;0.55;1" dur={`${DRAW_SECONDS}s`} repeatCount="indefinite" />
            <animate attributeName="opacity" values="1;1;0;0" keyTimes="0;0.8;0.92;1" dur={`${DRAW_SECONDS}s`} repeatCount="indefinite" />
          </>
        )}
      </path>
      <Cursor name="Brave Fox" color="#8B6CD9" at={still ? CIRCLE_END : [0, 0]}>
        {!still && (
          <animateMotion path={CIRCLE} keyPoints="0;1;1" keyTimes="0;0.55;1" calcMode="linear" dur={`${DRAW_SECONDS}s`} repeatCount="indefinite" />
        )}
      </Cursor>

      {/* Someone else, looking on. */}
      <Cursor name="Jolly Puffin" color={PEN.sky} at={[300, 36]}>
        {!still && (
          <animateTransform
            attributeName="transform" type="translate" additive="sum"
            values="0 0; 8 -5; 3 4; 0 0" dur="5s" repeatCount="indefinite"
          />
        )}
      </Cursor>
    </svg>
  )
}

function Note({ x, y, rot, color, lines, shadow }: { x: number; y: number; rot: number; color: string; lines: string[]; shadow: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot} 46 46)`}>
      <rect width="92" height="92" rx="3" fill={color} filter={`url(#${shadow})`} />
      <text x="10" y="24" fontSize="13" fontWeight="700" fill="#1F1D1A">
        {lines.map((line, i) => <tspan key={i} x="10" dy={i ? 17 : 0}>{line}</tspan>)}
      </text>
    </g>
  )
}

/** A live cursor, as the board shows them: an arrow and a name tag. */
function Cursor({ name, color, at, children }: { name: string; color: string; at: readonly [number, number]; children?: ReactNode }) {
  const tag = 16 + name.length * 5.8
  return (
    <g transform={`translate(${at[0]} ${at[1]})`}>
      {children}
      <g transform="translate(-3 -2)">
        <path d="M3 2l3 16 3.5-7 7-3z" fill={color} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
        <rect x="14" y="17" width={tag} height="18" rx="4" fill={color} />
        <text x="22" y="30" fontSize="11" fontWeight="700" fill="white">{name}</text>
      </g>
    </g>
  )
}
