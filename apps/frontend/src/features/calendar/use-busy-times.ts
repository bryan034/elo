import { useEffect, useRef, useState } from 'react';
import { CalendarError, loadCalendars, syncCalendars, type BusyTime } from '@/lib/api/calendars';
import { isAbortError } from '@/lib/errors';

export const BUSY_REFRESH_MS = 60_000;

/** Keeps imported busy times current while the calendar is open and reports when the server changed the roadmap workspace. */
export function useBusyTimes(token: string | undefined, onWorkspaceChanged: () => void) {
 const [busy, setBusy] = useState<BusyTime[]>([]);
 const [failed, setFailed] = useState(false);
 const changed = useRef(onWorkspaceChanged);
 changed.current = onWorkspaceChanged;

 useEffect(() => {
  if (!token) return;
  const controller = new AbortController();
  let running = false, connected = false, version: number | null = null;
  const refresh = async () => {
   if (running) return;
   running = true;
   try {
    const state = await (connected ? syncCalendars : loadCalendars)(token, controller.signal);
    connected = state.connections.length > 0;
    setBusy(state.busy);
    setFailed(state.connections.some(item => !!item.error));
    if (version !== null && version !== state.workspace_version) changed.current();
    version = state.workspace_version;
   } catch (cause) {
    if (!isAbortError(cause) && !(cause instanceof CalendarError && cause.status === 404)) setFailed(true);
   } finally { running = false; }
  };
  const refreshIfVisible = () => { if (!document.hidden) void refresh(); };
  void refresh();
  const timer = setInterval(refreshIfVisible, BUSY_REFRESH_MS);
  document.addEventListener('visibilitychange', refreshIfVisible);
  return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', refreshIfVisible); };
 }, [token]);

 return { busy, failed };
}
