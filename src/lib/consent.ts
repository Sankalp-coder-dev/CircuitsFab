/** Local-only browser storage for user circuits and lesson progress (no ads, no tracking). */
const NAME = 'circuitfab_ok';
let now: 'yes' | 'no' | null = null;
export function consent(): 'yes' | 'no' | null {
  if (now) return now;
  return (now = 'yes');
}
export function setConsent(yes: boolean) {
  now = yes ? 'yes' : 'no';
  if (!yes) return;
  try { localStorage.setItem(NAME, '1'); } catch { /* storage blocked */ }
}
