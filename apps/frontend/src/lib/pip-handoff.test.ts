import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { storePipHandoff, takePipHandoff, usePipHandoff } from './pip-handoff';

afterEach(() => { vi.useRealTimers(); });

it('hands a message to its chat once', () => {
 storePipHandoff('career_goal_chat', 'Help me change my goal');
 expect(takePipHandoff('career_discovery_chat')).toBeNull();
 expect(takePipHandoff('career_goal_chat')).toBe('Help me change my goal');
 expect(takePipHandoff('career_goal_chat')).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
});

it('drops a handoff older than two minutes', () => {
 vi.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
 storePipHandoff('career_discovery_chat', 'Plan my weekends');
 vi.setSystemTime(new Date('2026-12-01T00:02:01Z'));
 expect(takePipHandoff('career_goal_chat')).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 storePipHandoff('career_discovery_chat', 'Plan my weekends');
 vi.setSystemTime(new Date('2026-12-01T00:05:00Z'));
 expect(takePipHandoff('career_discovery_chat')).toBeNull();
});

it('ignores malformed stored values', () => {
 sessionStorage.setItem('elo.pip.handoff', '{"target":"career_goal_chat"}');
 expect(takePipHandoff('career_goal_chat')).toBeNull();
 sessionStorage.setItem('elo.pip.handoff', 'not json');
 expect(takePipHandoff('career_goal_chat')).toBeNull();
});

it('delivers a handoff stored while its chat is already open, and only to that chat', () => {
 const discovery = vi.fn(), goal = vi.fn();
 renderHook(() => { usePipHandoff('career_discovery_chat', discovery); usePipHandoff('career_goal_chat', goal); });
 expect(discovery).not.toHaveBeenCalled();
 act(() => storePipHandoff('career_discovery_chat', 'Help me replan the sessions I missed.'));
 expect(discovery).toHaveBeenCalledWith('Help me replan the sessions I missed.');
 expect(goal).not.toHaveBeenCalled();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
});

it('waits until the chat is ready before taking a stored handoff', () => {
 storePipHandoff('career_goal_chat', 'Change my goal');
 const receive = vi.fn();
 const { rerender } = renderHook(({ ready }) => usePipHandoff('career_goal_chat', receive, ready), { initialProps: { ready: false } });
 expect(receive).not.toHaveBeenCalled();
 rerender({ ready: true });
 expect(receive).toHaveBeenCalledWith('Change my goal');
});
