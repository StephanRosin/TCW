import { useId } from "react";
import { flight, patterns, type Setup } from "./model.js";

function Head({ pattern }: { pattern: string }) {
  const [m = 16, c = 19] = pattern.split("×").map(Number);
  return (
    <g>
      <path d="M-146 0 Q-55 0 8 -73 M-146 0 Q-55 0 8 73" stroke="#92cfff" strokeWidth="10" fill="none" />
      <rect x="-292" y="-13" width="166" height="26" rx="5" fill="#d7ebff" />
      {Array.from({ length: 15 }, (_, i) => (
        <path key={i} stroke="#527191" d={`M${-290 + i * 11} -13l8 26`} />
      ))}
      <rect x="-298" y="-16" width="11" height="32" rx="4" fill="#fa7954" />
      <ellipse cx="126" rx="151" ry="114" stroke="#83abd7" fill="#102544" strokeWidth="10" />
      {[m, c].map((n, j) => (
        <g key={j} stroke={j ? "#e5f5ff" : "#92cfff"} strokeOpacity=".83" strokeWidth="1.4">
          {Array.from({ length: n }, (_, i) => {
            const u = ((2 * i + 1 - n) / n) * 0.95,
              v = Math.sqrt(1 - u * u);
            return (
              <line
                key={i}
                x1={126 + 151 * (j ? u : -v)}
                x2={126 + 151 * (j ? u : v)}
                y1={114 * (j ? -v : u)}
                y2={114 * (j ? v : u)}
              />
            );
          })}
        </g>
      ))}
      <path d="M86 -110 A151 114 0 0 1 267 42" fill="none" stroke="#ff805b" strokeWidth="10" />
    </g>
  );
}

export function Drawing({ scene, setup: s }: { scene: number; setup: Setup }) {
  const id = useId();
  return (
    <svg aria-hidden="true" viewBox="-320 -195 640 390" className="rg-drawing">
      <defs>
        <pattern id={id} patternUnits="userSpaceOnUse" width="32" height="32">
          <path d="M0 32V0H32" fill="none" stroke="#8fb4e3" opacity=".23" />
        </pattern>
      </defs>
      <rect width="640" height="390" x="-320" y="-195" fill={`url(#${id})`} />
      {scene === 5 ? (
        <g>
          <path d="M-270 90h540m-270 0v-22" stroke="#fff" strokeWidth={3} />
          {[s.angleA, s.angleB].map((a, i) => (
            <polyline
              key={i}
              fill="none"
              strokeWidth="4"
              stroke={i ? "#ff805b" : "#8fb4e3"}
              points={flight(a, s.speed, s.spin)
                .path.map((p) => p.x * 22 - 270 + "," + (90 - p.y * 22))
                .join(" ")}
            />
          ))}
        </g>
      ) : scene === 4 || scene === 6 ? (
        <g transform="rotate(-20)">
          <path d="M-220 5H220" stroke="#78afea" strokeWidth="40" />
          <path d="M0 -160V160" stroke="#ff805b" strokeWidth="47" />
          <circle r="44" fill="none" stroke="white" strokeDasharray="4 5" />
        </g>
      ) : (
        <g transform={scene === 2 ? "translate(-135 0) scale(1.25)" : "rotate(-20)"}>
          <Head pattern={patterns[s.pattern]!} />
          {scene === 1 && (
            <>
              <path d="M-211 -65v130" stroke="#8fb4e3" strokeWidth="5" />
              <circle r="11" fill="#ff805b" />
            </>
          )}
          {scene === 3 && (
            <g transform="translate(-50 90) scale(.6)">
              <Head pattern="16×19" />
            </g>
          )}
          {scene < 0 && (
            <g stroke="#ebf7ff" fill="#fe815b" strokeWidth="2">
              <path d="M-90 0v-84h50M199 22v124h-55" fill="none" />
              <circle cx="-90" r="6" />
              <circle cx="199" cy="22" r="6" />
            </g>
          )}
        </g>
      )}
    </svg>
  );
}
