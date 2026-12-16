// "Privacy preferences" buttons render with the page; the consent manager
// loads as its own chunk (site-consent.tsx). A press before it has loaded
// waits for it.
let pending = false;
const listeners = new Set<() => void>();

export function requestPrivacyPreferences() {
  if (listeners.size === 0) pending = true;
  for (const listener of listeners) listener();
}

export function onPrivacyPreferencesRequest(listener: () => void) {
  listeners.add(listener);
  if (pending) {
    pending = false;
    listener();
  }
  return () => {
    listeners.delete(listener);
  };
}
