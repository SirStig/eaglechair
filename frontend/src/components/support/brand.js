/** Eagle Bot branding and placement shared by the launcher and the panel. */

// Eagle Chair's eagle mark (black, transparent) on the brand gold
export const EAGLE_MARK = '/assets/eagle-mark.png';

/** Launcher bottom edge: safe-area inset, plus room for the admin toolbar. */
export const launcherBottom = (lift) =>
  `calc(max(1.25rem, calc(env(safe-area-inset-bottom) + 0.75rem)) + ${lift})`;
