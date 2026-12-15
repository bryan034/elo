const EVENT = 'elo:analytics-choice';

export function announceAnalyticsChoice(enabled: boolean) {
 window.dispatchEvent(new CustomEvent<boolean>(EVENT, { detail: enabled }));
}

export function onAnalyticsChoice(listener: (enabled: boolean) => void) {
 const handle = (event: Event) => listener((event as CustomEvent<boolean>).detail === true);
 window.addEventListener(EVENT, handle);
 return () => window.removeEventListener(EVENT, handle);
}
