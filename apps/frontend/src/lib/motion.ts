export type Motion = 'device' | 'reduce';
export const motionCookie = 'elo-motion';

export function parseMotion(value: string | null | undefined): Motion {
 return value === 'reduce' ? 'reduce' : 'device';
}
