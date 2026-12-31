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

export function AuthArt({ side }: { side: 'left' | 'right' }) {
  return (
    <div aria-hidden="true" className="mnx-art hidden min-w-0 justify-center self-start lg:sticky lg:top-[max(1.5rem,calc(50vh-13rem))] lg:flex">
      {side === 'left' ? <DoctorScene /> : <PatientScene />}
    </div>
  );
}

/** Phones and tablets: both people in a small row above the form. */
export function AuthArtSmall() {
  return (
    <div aria-hidden="true" className="mnx-art mx-auto mb-4 flex h-32 w-full max-w-md items-start justify-around overflow-hidden lg:hidden">
      <div className="w-36"><DoctorScene /></div>
      <div className="w-36"><PatientScene /></div>
    </div>
  );
}
