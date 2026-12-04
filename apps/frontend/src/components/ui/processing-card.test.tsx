import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProcessingCard, stepProgress } from './processing-card';

afterEach(() => vi.useRealTimers());

const card = (percent: number, ceiling: number, paused = false) => <ProcessingCard title="Working" progressLabel="Step" percent={percent} ceiling={ceiling} paused={paused} footer={null} />;

describe('ProcessingCard progress', () => {
 it('adds one percentage point every 1500 ms and stops one below the next stage threshold', () => {
  vi.useFakeTimers();
  render(card(30, 50));
  const bar = screen.getByRole('progressbar', { name: 'Step' });
  expect(bar).toHaveAttribute('aria-valuenow', '30');
  act(() => vi.advanceTimersByTime(1499));
  expect(bar).toHaveAttribute('aria-valuenow', '30');
  act(() => vi.advanceTimersByTime(1));
  expect(bar).toHaveAttribute('aria-valuenow', '31');
  act(() => vi.advanceTimersByTime(1500));
  expect(bar).toHaveAttribute('aria-valuenow', '32');
  act(() => vi.advanceTimersByTime(60000));
  expect(bar).toHaveAttribute('aria-valuenow', '49');
 });

 it('jumps to the next stage threshold and keeps climbing from there', () => {
  vi.useFakeTimers();
  const view = render(card(30, 50));
  act(() => vi.advanceTimersByTime(2000));
  view.rerender(card(50, 75));
  const bar = screen.getByRole('progressbar');
  expect(bar).toHaveAttribute('aria-valuenow', '50');
  act(() => vi.advanceTimersByTime(1500));
  expect(bar).toHaveAttribute('aria-valuenow', '51');
 });

 it('holds while paused', () => {
  vi.useFakeTimers();
  render(card(30, 50, true));
  act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
 });

 it('derives the ceiling from the next step state', () => {
  expect(stepProgress(['now', 'next', 'next', 'next'], ['done', 'now', 'next', 'next'])).toEqual({ percent: 13, ceiling: 38 });
  expect(stepProgress(['done', 'done', 'done', 'now'])).toEqual({ percent: 88, ceiling: 100 });
 });
});
