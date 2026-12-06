import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SkillLine } from './skill-gains';

const skills = [{ name: 'Python' }, { name: 'Statistics' }];

afterEach(() => vi.restoreAllMocks());

it('shows no toggle when every skill fits on one line', () => {
 render(<SkillLine skills={skills} />);
 expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
});

it('expands a clamped skill line downwards and collapses it again', () => {
 vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(64);
 vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(30);
 const { container } = render(<SkillLine skills={skills} />);
 const line = container.querySelector('.rv-skills')!;
 expect(line).not.toHaveClass('open');
 fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
 expect(line).toHaveClass('open');
 fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
 expect(line).not.toHaveClass('open');
});
