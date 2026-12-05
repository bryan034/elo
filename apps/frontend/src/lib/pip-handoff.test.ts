import { afterEach, expect, it, vi } from 'vitest';
import { storePipHandoff, takePipHandoff } from './pip-handoff';

afterEach(() => { vi.useRealTimers(); });

it('hands a message to its chat once', () => {
 storePipHandoff('career_goal_chat', 'Help me change my goal');
 expect(takePipHandoff('roadmap_adviser_chat')).toBeNull();
 expect(takePipHandoff('career_goal_chat')).toBe('Help me change my goal');
 expect(takePipHandoff('career_goal_chat')).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
});

it('drops a handoff older than two minutes', () => {
 vi.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
 storePipHandoff('roadmap_adviser_chat', 'Plan my weekends');
 vi.setSystemTime(new Date('2026-12-01T00:02:01Z'));
 expect(takePipHandoff('career_goal_chat')).toBeNull();
 expect(sessionStorage.getItem('elo.pip.handoff')).toBeNull();
 storePipHandoff('roadmap_adviser_chat', 'Plan my weekends');
 vi.setSystemTime(new Date('2026-12-01T00:05:00Z'));
 expect(takePipHandoff('roadmap_adviser_chat')).toBeNull();
});

it('ignores malformed stored values', () => {
 sessionStorage.setItem('elo.pip.handoff', '{"target":"career_goal_chat"}');
 expect(takePipHandoff('career_goal_chat')).toBeNull();
 sessionStorage.setItem('elo.pip.handoff', 'not json');
 expect(takePipHandoff('career_goal_chat')).toBeNull();
});
