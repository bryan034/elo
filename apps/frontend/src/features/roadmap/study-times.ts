import { useEffect, useRef, useState } from 'react';
import { toMinutes } from './roadmap-day';
import type { RoadmapActions } from './day-list';
import type { FreeDay } from './types';

export function useStudyTimes(read: RoadmapActions['freeTimes'], version: number, minutes: number, today: string, now: number | null, disabled: boolean) {
 const reader = useRef(read);
 reader.current = read;
 const [options, setOptions] = useState<{ key: string; days: FreeDay[] }>();
 const key = [version, minutes, today].join('/');
 useEffect(() => {
  if (disabled || minutes < 5 || minutes > 480) return;
  let live = true;
  const timer = setTimeout(async () => {
   const result = await reader.current(minutes);
   if (live && result?.version === version && result.today === today) {
    setOptions({ key, days: result.days.filter(day => day.kind === 'study' && !day.rest_day) });
   }
  }, 180);
  return () => { live = false; clearTimeout(timer); };
 }, [disabled, key, version, minutes, today]);
 if (disabled || options?.key !== key) return [];
 return options.days.flatMap(day => {
  const time = day.starts.find(start => day.date > today || (day.date === today && toMinutes(start) >= (now ?? 0)));
  return time ? [{ date: day.date, time }] : [];
 });
}
