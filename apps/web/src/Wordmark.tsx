// Custom condensed lettering. Separating the two words lets the mobile title
// share the same contours without relying on installed display fonts.
export function Wordmark(){
  return <h1 aria-label="Lofi Citadel">
    <svg aria-hidden="true" viewBox="0 0 198 100" fill="currentColor">
      <path d="M0 0H21V81H43V100H0Z"/>
      <path fillRule="evenodd" d="M75 0Q104 0 104 26V74Q104 100 75 100Q46 100 46 74V26Q46 0 75 0M75 16Q68 16 68 25V75Q68 84 75 84Q82 84 82 75V25Q82 16 75 16"/>
      <path d="M111 0H164V19H133V41H159V60H133V100H111ZM171 0H193V100H171Z"/>
    </svg>
    <svg aria-hidden="true" viewBox="0 0 390 100" fill="currentColor">
      <path d="M58 41H36V25Q36 16 29 16Q22 16 22 25V75Q22 84 29 84Q36 84 36 75V58H58V74Q58 100 29 100Q0 100 0 74V26Q0 0 29 0Q58 0 58 26Z"/>
      <path d="M64 0H86V100H64ZM91 0H147V19H130V100H108V19H91Z"/>
      <path fillRule="evenodd" d="M139 100 155 0H188L204 100H181L179 82H164L162 100ZM166 64H177L171 17Z"/>
      <path fillRule="evenodd" d="M209 0H238Q266 0 266 25V75Q266 100 238 100H209ZM231 18V82H235Q244 82 244 74V26Q244 18 235 18Z"/>
      <path d="M272 0H319V19H294V40H316V59H294V81H319V100H272ZM325 0H347V81H365V100H325Z"/>
      <path fill="var(--flare)" d="M370 80H390V100H370Z"/>
    </svg>
  </h1>;
}
