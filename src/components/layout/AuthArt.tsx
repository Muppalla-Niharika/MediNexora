'use client';

import { usePathname } from 'next/navigation';

/**
 * Decorative moving pictures beside the login and signup forms.
 * No words inside, so nothing needs translating; hidden from screen readers.
 */
function Rx({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="66" height="84" rx="8" fill="#ffffff" stroke="#cfe3df" strokeWidth="2" />
      <path d="M12 14v20M12 14h7a5.5 5.5 0 0 1 0 11h-7M18 25l11 13M29 26 19 38" fill="none" stroke="#0f766e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 50h42M12 60h34" stroke="#cbd5df" strokeWidth="4" strokeLinecap="round" />
      <path className="mnx-art-draw" d="M34 74c4-6 6 3 9-1s5 2 11-2" fill="none" stroke="#102a43" strokeWidth="2.2" strokeLinecap="round" pathLength={1} />
    </g>
  );
}

function DoctorScene() {
  return (
    <svg viewBox="0 0 320 440" className="h-auto w-full max-w-[320px]" fill="none">
      <ellipse cx="160" cy="236" rx="146" ry="158" fill="#dff1ed" />
      <ellipse cx="160" cy="412" rx="112" ry="13" fill="#102a43" opacity=".1" />

      <g className="mnx-art-float">
        <rect x="22" y="66" width="94" height="54" rx="14" fill="#ffffff" stroke="#cfe3df" strokeWidth="2" />
        <path className="mnx-art-pulse" d="M32 95h16l6-14 9 26 8-19 5 7h28" stroke="#e25c4a" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      </g>

      <g className="mnx-art-breathe">
        <path d="M112 118c-6-52 20-74 50-74s56 22 50 74c-2 24-8 38-14 44h-72c-6-6-12-20-14-44Z" fill="#33231c" />
        <circle cx="162" cy="40" r="17" fill="#33231c" />
        <path d="M146 150h32v34h-32z" fill="#b9774a" />
        <path d="M84 408c-6-86-6-150 6-186 7-22 32-34 72-38 40 4 65 16 72 38 12 36 12 100 6 186Z" fill="#ffffff" stroke="#c9d8e2" strokeWidth="2.5" />
        <path d="M140 183c6 14 38 14 44 0l12 5-34 78-34-78Z" fill="#0f9b8e" />
        <path d="m128 187 34 80-22 141M196 187l-34 80" stroke="#c9d8e2" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M124 106c0-30 14-46 38-46s38 16 38 46c0 32-16 54-38 54s-38-22-38-54Z" fill="#cd8a5b" />
        <path d="M122 104c4-28 18-44 42-46 22 2 34 16 38 46-14-6-22-14-28-26-10 14-28 24-52 26Z" fill="#33231c" />
        <g className="mnx-art-blink" fill="#241812"><ellipse cx="147" cy="113" rx="3.8" ry="4.8" /><ellipse cx="177" cy="113" rx="3.8" ry="4.8" /></g>
        <path d="M140 102c4-3 9-3 13-1M171 101c4-2 9-2 13 1" stroke="#33231c" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M149 131c6 10 20 10 26 0Z" fill="#ffffff" stroke="#8c4a2b" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="137" cy="127" r="6" fill="#e07a5f" opacity=".35" /><circle cx="187" cy="127" r="6" fill="#e07a5f" opacity=".35" />
        <path d="M134 187c-6 40 4 62 24 62s34-22 30-62" stroke="#243b53" strokeWidth="5" strokeLinecap="round" />
        <path d="M158 249v26" stroke="#243b53" strokeWidth="5" />
        <circle cx="158" cy="284" r="11" fill="#7b93a7" stroke="#243b53" strokeWidth="4" />
        <path d="M94 226c-20 34-26 70-18 104 4 14 18 18 30 12l50-24-10-20-38 14c-2-22 2-40 10-58Z" fill="#ffffff" stroke="#c9d8e2" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx="156" cy="307" r="13" fill="#cd8a5b" />
        <rect x="196" y="318" width="26" height="30" rx="4" fill="#eef4f7" stroke="#c9d8e2" strokeWidth="2" />
      </g>

      <g className="mnx-art-give">
        <Rx x={228} y={132} />
        <path d="M208 202c18 8 28 24 34 42l6-42 26 3c0 38-8 70-24 80-18 10-34-10-42-40Z" fill="#ffffff" stroke="#c9d8e2" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx="260" cy="190" r="13" fill="#cd8a5b" />
      </g>

      <g className="mnx-art-float mnx-art-late">
        <g transform="rotate(-32 48 372)"><rect x="24" y="360" width="50" height="24" rx="12" fill="#ffffff" /><path d="M36 360h13v24H36a12 12 0 0 1 0-24Z" fill="#e25c4a" /><rect x="24" y="360" width="50" height="24" rx="12" stroke="#b8493a" strokeWidth="2" /></g>
      </g>
    </svg>
  );
}

function PatientScene() {
  return (
    <svg viewBox="0 0 320 440" className="h-auto w-full max-w-[320px]" fill="none">
      <ellipse cx="160" cy="236" rx="146" ry="158" fill="#fdeedd" />
      <ellipse cx="160" cy="412" rx="112" ry="13" fill="#102a43" opacity=".1" />

      <g className="mnx-art-float mnx-art-late">
        <rect x="18" y="58" width="88" height="66" rx="14" fill="#ffffff" stroke="#f0d9bd" strokeWidth="2" />
        <g className="mnx-art-ring"><path d="M62 72c-11 0-16 8-16 18 0 9-4 11-6 14h44c-2-3-6-5-6-14 0-10-5-18-16-18Z" fill="#f2a93b" /><path d="M56 107a6.5 6.5 0 0 0 12 0" stroke="#c9821c" strokeWidth="4" strokeLinecap="round" /><circle cx="62" cy="70" r="3.5" fill="#c9821c" /></g>
        <circle className="mnx-art-dot" cx="102" cy="62" r="10" fill="#e25c4a" />
      </g>

      <g className="mnx-art-wave">
        <path d="M218 246c30-14 44-46 46-84l-26-4c-2 26-12 44-32 54Z" fill="#2f6f9f" />
        <path d="M238 160c-2-10-2-22 2-32 2-6 9-5 9 1l1-9c1-6 9-6 9 0v9c1-6 9-5 9 1v11c1-4 7-3 7 2 0 9-4 16-10 20Z" fill="#e3a778" />
      </g>

      <g className="mnx-art-breathe">
        <path d="M144 152h34v34h-34z" fill="#d1925f" />
        <path d="M82 408c-6-86-4-150 10-184 9-22 34-34 70-38 36 4 61 16 70 38 14 34 16 98 10 184Z" fill="#2f6f9f" />
        <path d="M140 185c4 18 38 18 44 0l-22-3Z" fill="#ffffff" />
        <path d="M162 208v200" stroke="#245a83" strokeWidth="2.5" />
        <circle cx="162" cy="236" r="3.5" fill="#dcebf5" /><circle cx="162" cy="268" r="3.5" fill="#dcebf5" />
        <circle cx="122" cy="116" r="9" fill="#d99a68" /><circle cx="202" cy="116" r="9" fill="#d99a68" />
        <path d="M122 106c0-32 14-50 40-50s40 18 40 50c0 34-16 58-40 58s-40-24-40-58Z" fill="#e3a778" />
        <path d="M118 106c-6-36 12-62 46-62 32 0 48 24 42 62-6-10-10-18-12-30-22 6-46 6-62-2-2 14-8 22-14 32Z" fill="#c9ced3" />
        <path d="M137 113c3-6 10-6 13 0M174 113c3-6 10-6 13 0" stroke="#3a2a20" strokeWidth="3.4" strokeLinecap="round" />
        <path d="M136 98c4-4 10-4 14-2M174 96c4-2 10-2 14 2" stroke="#a7adb3" strokeWidth="3.4" strokeLinecap="round" />
        <path d="M142 129c6 20 34 20 40 0Z" fill="#8c3b2e" /><path d="M146 129h32c-2 6-30 6-32 0Z" fill="#ffffff" />
        <circle cx="133" cy="128" r="7.5" fill="#e07a5f" opacity=".4" /><circle cx="191" cy="128" r="7.5" fill="#e07a5f" opacity=".4" />
      </g>

      <g className="mnx-art-paper"><rect x="106" y="242" width="54" height="66" rx="6" fill="#ffffff" stroke="#d8dee4" strokeWidth="2" /><path d="M116 258h34M116 268h26" stroke="#cbd5df" strokeWidth="4" strokeLinecap="round" /></g>
      <path d="M76 292a8 8 0 0 1 8-8h34l10 12h64a8 8 0 0 1 8 8v62a8 8 0 0 1-8 8H84a8 8 0 0 1-8-8Z" fill="#0f766e" />
      <path d="M76 310h124v56a8 8 0 0 1-8 8H84a8 8 0 0 1-8-8Z" fill="#14958a" />
      <path d="M138 326v30M123 341h30" stroke="#ffffff" strokeWidth="8" strokeLinecap="round" />
      <path d="M92 226c-20 34-30 70-26 106 2 14 16 18 26 10l10-14-8-14c0-20 6-40 18-58Z" fill="#2a658f" />
      <circle cx="88" cy="334" r="14" fill="#e3a778" />

      <g className="mnx-art-pop">
        <circle cx="262" cy="326" r="26" fill="#ffffff" stroke="#bfe3dc" strokeWidth="2.5" />
        <path className="mnx-art-draw" d="m250 327 9 9 17-19" stroke="#0f766e" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      </g>
      <path className="mnx-art-heart" d="M66 196c-12-9-17-16-13-23 4-6 11-4 13 2 2-6 9-8 13-2 4 7-1 14-13 23Z" fill="#e25c4a" />
    </svg>
  );
}

function DoctorTwoScene() {
  return (
    <svg viewBox="0 0 320 440" className="h-auto w-full max-w-[320px]" fill="none">
      <ellipse cx="160" cy="236" rx="146" ry="158" fill="#e2ebf8" />
      <ellipse cx="160" cy="412" rx="112" ry="13" fill="#102a43" opacity=".1" />

      <g className="mnx-art-float">
        <path d="M236 64c16-3 27-8 35-15 8 7 19 12 35 15 1 38-11 60-35 72-24-12-36-34-35-72Z" fill="#0f766e" />
        <path className="mnx-art-draw" d="m255 90 12 13 22-26" stroke="#ffffff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      </g>

      <g className="mnx-art-breathe">
        <path d="M140 150h40v36h-40z" fill="#dda377" />
        <path d="M74 408c-6-86-4-150 12-184 10-22 36-34 74-38 38 4 64 16 74 38 16 34 18 98 12 184Z" fill="#3467a8" />
        <path d="M134 187c4 28 18 40 26 46 8-6 22-18 26-46l-26-3Z" fill="#f0bb91" />
        <path d="m130 188 30 48 30-48" stroke="#274f85" strokeWidth="5" strokeLinejoin="round" />
        <rect x="190" y="252" width="34" height="42" rx="5" fill="#ffffff" /><circle cx="207" cy="266" r="6" fill="#f0bb91" /><path d="M197 282h20" stroke="#9fb3c8" strokeWidth="4" strokeLinecap="round" />
        <circle cx="119" cy="114" r="9" fill="#e4ab80" /><circle cx="201" cy="114" r="9" fill="#e4ab80" />
        <path d="M120 100c0-30 14-46 40-46s40 16 40 46c0 40-16 64-40 64s-40-24-40-64Z" fill="#f0bb91" />
        <path d="M120 116c4 10 10 12 18 10 6-6 38-6 44 0 8 2 14 0 18-10 0 34-14 54-40 54s-40-20-40-54Z" fill="#5a3825" />
        <path d="M144 134c6 14 26 14 32 0Z" fill="#ffffff" stroke="#8c4a2b" strokeWidth="2" strokeLinejoin="round" />
        <path d="M116 100c-6-34 8-60 44-62 34-2 54 22 44 62-4-6-6-14-8-22-18 2-40-2-54-12-6 10-16 18-26 34Z" fill="#5a3825" />
        <g className="mnx-art-blink" fill="#241812"><ellipse cx="143" cy="107" rx="3.8" ry="4.6" /><ellipse cx="177" cy="107" rx="3.8" ry="4.6" /></g>
        <rect x="128" y="96" width="29" height="23" rx="9" stroke="#243b53" strokeWidth="3" /><rect x="163" y="96" width="29" height="23" rx="9" stroke="#243b53" strokeWidth="3" /><path d="M157 105h6" stroke="#243b53" strokeWidth="3" />
      </g>

      <g className="mnx-art-give mnx-art-late">
        <rect x="58" y="236" width="104" height="136" rx="10" fill="#b7793f" />
        <rect x="67" y="248" width="86" height="116" rx="5" fill="#ffffff" />
        <rect x="90" y="228" width="40" height="17" rx="6" fill="#7b93a7" />
        <path className="mnx-art-draw" d="m77 272 5 6 9-11" stroke="#0f766e" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
        <path className="mnx-art-draw" d="m77 300 5 6 9-11" stroke="#0f766e" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
        <path className="mnx-art-draw" d="m77 328 5 6 9-11" stroke="#0f766e" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
        <path d="M100 273h42M100 301h34M100 329h42" stroke="#cbd5df" strokeWidth="5" strokeLinecap="round" />
      </g>
      <circle cx="62" cy="322" r="14" fill="#f0bb91" />
      <path d="M244 256c18 28 20 60 4 82-14 16-38 20-78 18l-2-24c28 0 46-2 52-10 6-10 4-22-4-40Z" fill="#2d5c97" />
      <circle cx="164" cy="344" r="14" fill="#f0bb91" />
    </svg>
  );
}

function FamilyScene() {
  return (
    <svg viewBox="0 0 320 440" className="h-auto w-full max-w-[320px]" fill="none">
      <ellipse cx="160" cy="236" rx="146" ry="158" fill="#fbe6ea" />
      <ellipse cx="160" cy="412" rx="122" ry="13" fill="#102a43" opacity=".1" />

      <g className="mnx-art-breathe">
        <path d="M66 128c-14-52 14-84 54-84s70 30 58 86c-4 30 6 50 14 74-26 12-122 12-140 0 10-26 18-46 14-76Z" fill="#1f1a24" />
        <path d="M104 152h34v32h-34z" fill="#8a5636" />
        <path d="M36 408c-4-80 0-146 14-180 8-24 34-38 70-42 38 4 62 18 72 42 14 34 18 100 14 180Z" fill="#d9577a" />
        <path d="M100 184c4 20 38 20 42 0l-21-4Z" fill="#9c6340" />
        <path d="M82 104c0-30 14-46 38-46s40 16 40 46c0 34-16 58-40 58s-38-24-38-58Z" fill="#a86d48" />
        <path d="M80 108c0-32 16-54 42-54 24 0 40 20 40 52-20-6-34-18-42-32-8 16-22 28-40 34Z" fill="#1f1a24" />
        <g className="mnx-art-blink" fill="#1c1210"><ellipse cx="105" cy="113" rx="3.8" ry="4.8" /><ellipse cx="137" cy="113" rx="3.8" ry="4.8" /></g>
        <path d="M98 101c4-3 9-3 13-1M131 100c4-2 9-2 13 1" stroke="#1f1a24" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M107 131c6 12 22 12 28 0Z" fill="#ffffff" stroke="#7a3a24" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="93" cy="127" r="6.5" fill="#d9577a" opacity=".4" /><circle cx="149" cy="127" r="6.5" fill="#d9577a" opacity=".4" />
        <path d="M46 238c-22 36-26 74-14 100 8 14 24 12 44 2l28-20-10-22-28 12c-2-18 4-36 14-52Z" fill="#c4486b" />
      </g>

      <g className="mnx-art-give">
        <rect x="88" y="236" width="50" height="88" rx="10" fill="#243b53" />
        <rect x="93" y="244" width="40" height="70" rx="5" fill="#eefaf7" />
        <g className="mnx-art-ring"><path d="M113 254c-8 0-11 6-11 13 0 6-3 8-4 10h30c-1-2-4-4-4-10 0-7-3-13-11-13Z" fill="#f2a93b" /><path d="M109 279a4.5 4.5 0 0 0 8 0" stroke="#c9821c" strokeWidth="3" strokeLinecap="round" /></g>
        <rect x="100" y="293" width="26" height="12" rx="6" fill="#0f766e" />
        <circle cx="98" cy="318" r="13" fill="#a86d48" />
      </g>

      <g className="mnx-art-wave">
        <path d="M262 324c18-8 26-28 26-52l-19-1c-1 16-7 28-20 34Z" fill="#f2b84b" />
        <circle cx="279" cy="264" r="12" fill="#a86d48" />
      </g>
      <path d="M214 270h24v24h-24z" fill="#8a5636" />
      <path d="M176 408c-4-44-2-78 8-96 8-14 22-20 42-22 20 2 34 8 42 22 10 18 12 52 8 96Z" fill="#f2b84b" />
      <path className="mnx-art-heart" d="M226 356c-14-10-20-18-15-26 4-7 12-5 15 2 3-7 11-9 15-2 5 8-1 16-15 26Z" fill="#ffffff" />
      <path d="M192 226c0-26 12-40 34-40s34 14 34 40c0 30-14 50-34 50s-34-20-34-50Z" fill="#a86d48" />
      <path d="M190 224c-4-30 12-50 38-50 24 0 38 18 34 50-6-6-10-12-12-20-14 6-32 6-44 0-4 10-8 14-16 20Z" fill="#1f1a24" />
      <path d="M206 231c3-6 9-6 12 0M234 231c3-6 9-6 12 0" stroke="#1c1210" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M212 246c4 13 24 13 28 0Z" fill="#8c2f3b" />
      <circle cx="202" cy="244" r="6" fill="#d9577a" opacity=".4" /><circle cx="250" cy="244" r="6" fill="#d9577a" opacity=".4" />

      <g className="mnx-art-float mnx-art-late">
        <rect x="212" y="78" width="86" height="58" rx="14" fill="#ffffff" stroke="#f3cdd6" strokeWidth="2" />
        <rect x="223" y="90" width="26" height="34" rx="4" fill="#e2ebf8" /><path d="M229 100h14M229 107h14M229 114h9" stroke="#3467a8" strokeWidth="3" strokeLinecap="round" />
        <path className="mnx-art-draw" d="m260 108 8 8 15-17" stroke="#0f766e" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      </g>
    </svg>
  );
}

/** Create account shows a different doctor and family from the other account pages. */
function useScenes() {
  const signup = usePathname() === '/signup';
  return { Left: signup ? DoctorTwoScene : DoctorScene, Right: signup ? FamilyScene : PatientScene };
}

export function AuthArt({ side }: { side: 'left' | 'right' }) {
  const { Left, Right } = useScenes();
  return (
    <div aria-hidden="true" className="mnx-art hidden min-w-0 justify-center self-start lg:sticky lg:top-[max(1.5rem,calc(50vh-13rem))] lg:flex">
      {side === 'left' ? <Left /> : <Right />}
    </div>
  );
}

/** Phones and tablets: both people in a small row above the form. */
export function AuthArtSmall() {
  const { Left, Right } = useScenes();
  return (
    <div aria-hidden="true" className="mnx-art mx-auto mb-4 flex h-32 w-full max-w-md items-start justify-around overflow-hidden lg:hidden">
      <div className="w-36"><Left /></div>
      <div className="w-36"><Right /></div>
    </div>
  );
}
