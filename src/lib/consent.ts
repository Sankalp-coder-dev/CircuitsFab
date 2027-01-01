/** In-built cookie consent for local browser storage of named boards and lesson progress (no ads, no tracking). */
const NAME = 'circuitfab_ok';
let now: 'yes' | 'no' | null = null;

function hasCookie(): boolean {
  if (typeof document === 'undefined') return false;
  return document.cookie.split(';').some((c) => c.trim() === `${NAME}=1`);
}

export function consent(): 'yes' | 'no' | null {
  if (now) return now;
  if (hasCookie()) return (now = 'yes');
  return null;
}

export function setConsent(yes: boolean) {
  now = yes ? 'yes' : 'no';
  if (typeof document === 'undefined') return;
  if (yes) {
    document.cookie = `${NAME}=1; max-age=31536000; path=/; SameSite=Lax`;
  } else {
    document.cookie = `${NAME}=; max-age=0; path=/; SameSite=Lax`;
  }
}
