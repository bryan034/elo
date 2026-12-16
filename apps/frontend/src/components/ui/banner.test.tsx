import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useBanner } from './banner';

function Harness() {
 const [banner, show] = useBanner();
 return <><button onClick={() => show('Changes saved')}>go</button>{banner}</>;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('shows the message and hides it after two seconds', () => {
 render(<Harness/>);
 const status = screen.getByRole('status');
 expect(status).not.toHaveClass('show');
 act(() => screen.getByText('go').click());
 expect(status).toHaveClass('show');
 expect(status).toHaveTextContent('Changes saved');
 act(() => { vi.advanceTimersByTime(1999); });
 expect(status).toHaveClass('show');
 act(() => { vi.advanceTimersByTime(1); });
 expect(status).not.toHaveClass('show');
});
