// Isometric keycaps, drawn in local coordinates so the legends follow the key faces.
export function Artwork() {
  return (
    <svg viewBox="0 0 350 160" className="artwork" aria-hidden>
      <defs>
        <linearGradient id="top" x2=".85" y2="1">
          <stop stopColor="var(--key-light, #91c9ff)" />
          <stop offset=".5" stopColor="var(--key, #478bff)" />
          <stop offset="1" stopColor="var(--key-shade, #2953ed)" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="var(--key, #4789ff)" />
          <stop offset=".48" stopColor="var(--key-shade, #325bf1)" />
          <stop offset=".53" stopColor="var(--key-shadow, #1c44cc)" />
          <stop offset="1" stopColor="var(--key-shade, #3058e5)" />
        </linearGradient>
        <linearGradient id="pearl" x2=".8" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="var(--key-highlight, #dae9ff)" />
        </linearGradient>
        <linearGradient id="side">
          <stop stopColor="var(--key-highlight, #b3d1ff)" />
          <stop offset=".48" stopColor="var(--key-highlight, #a3c3ff)" />
          <stop offset=".53" stopColor="var(--key-light, #759af3)" />
          <stop offset="1" stopColor="var(--key-highlight, #adcaff)" />
        </linearGradient>
        <filter id="blur" x="-.5" y="-1" width="2" height="3">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <path
          id="face"
          d="M-54 -6 -10 -31 Q0 -37 10 -31 L54 -6 Q65 0 54 7 L10 32 Q0 38 -10 32 L-54 7 Q-65 0 -54 -6Z"
        />
        <path id="wall" d="M-59.5 0H59.5V21 Q59.5 25 54 28 L10 53 Q0 59 -10 53 L-54 28 Q-59.5 25 -59.5 21Z" />
        <g id="cap">
          <use href="#face" fill="var(--key, #3d69da)" opacity=".34" y="35" filter="url(#blur)" />
          <use href="#wall" fill="url(#side)" />
          <use href="#face" fill="url(#pearl)" stroke="white" strokeWidth="2" />
        </g>
      </defs>
      <g fill="none" stroke="var(--key-light, #719fff)" opacity=".5">
        <path
          d="M20 130 218 16 325 78 150 179 M-15 70 146 163 M103 68 280 170 M240 105 363 34"
          strokeDasharray="4 4"
        />
        <path d="M49 48 142 -6 M275 148 350 105 M50 156 104 125" />
      </g>
      {[
        [49, 48],
        [82, 94],
        [301, 64],
        [275, 148],
        [220, 16]
      ].map(([cx, cy]) => (
        <circle
          key={cx}
          cx={cx}
          cy={cy}
          r="3.5"
          fill="var(--key-light, #8db3ff)"
          stroke="#eff7ff"
          strokeWidth="1.5"
        />
      ))}
      <g transform="translate(105 104) scale(.67)">
        <use href="#cap" />
        <path
          transform="matrix(.87 .5 -.87 .5 0 0)"
          d="M-6 -17 -11 17 M11 -17 6 17 M-16 -6 H18 M-18 6 H16"
          fill="none"
          stroke="var(--key, #507af3)"
          strokeLinecap="round"
          strokeWidth="5"
        />
      </g>
      <g transform="translate(268 74) scale(.74)">
        <use href="#cap" />
        <path
          transform="matrix(.87 .5 -.87 .5 0 0)"
          d="M-7 -17 Q-14 -17 -14 -12 V-6 Q-14 0 -21 0 Q-14 0 -14 6 V12 Q-14 17 -7 17 M7 -17 Q14 -17 14 -12 V-6 Q14 0 21 0 Q14 0 14 6 V12 Q14 17 7 17"
          fill="none"
          stroke="var(--key, #4c78ea)"
          strokeLinecap="round"
          strokeWidth="5"
        />
      </g>
      <g transform="translate(180 53) scale(1.08)">
        <use href="#face" fill="var(--key, #295ddd)" opacity=".46" y="43" filter="url(#blur)" />
        <use href="#wall" fill="url(#edge)" />
        <use href="#face" fill="url(#top)" stroke="var(--key-light, #9aceff)" strokeWidth="1.4" />
        <path
          transform="matrix(.87 .5 -.87 .5 0 0)"
          d="M-13 -11 -24 0 -13 11 M13 -11 24 0 13 11 M5 -16 -5 16"
          stroke="white"
          strokeWidth="5.5"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  )
}
