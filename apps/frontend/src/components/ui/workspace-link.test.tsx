import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WorkspaceLink } from './workspace-link';

vi.mock('next/link', () => ({
 default: ({ prefetch, ...props }: ComponentProps<'a'> & { prefetch: boolean }) =>
  <a {...props} data-prefetch={prefetch}/>,
}));

it('prepares only the intended workspace destination without activating it', () => {
 const activate = vi.fn();
 render(<>
  <WorkspaceLink href="/cv" onClick={activate}>Skills</WorkspaceLink>
  <WorkspaceLink href="/roadmap">Roadmap</WorkspaceLink>
 </>);
 const skills = screen.getByRole('link', { name: 'Skills' });
 expect(skills).toHaveAttribute('data-prefetch', 'false');
 fireEvent.mouseEnter(skills);
 expect(skills).toHaveAttribute('data-prefetch', 'true');
 fireEvent.mouseLeave(skills);
 expect(skills).toHaveAttribute('data-prefetch', 'false');
 fireEvent.focus(skills);
 expect(skills).toHaveAttribute('data-prefetch', 'true');
 fireEvent.blur(skills);
 expect(skills).toHaveAttribute('data-prefetch', 'false');
 fireEvent.touchStart(skills);
 expect(skills).toHaveAttribute('data-prefetch', 'true');
 expect(screen.getByRole('link', { name: 'Roadmap' })).toHaveAttribute('data-prefetch', 'false');
 expect(activate).not.toHaveBeenCalled();
});
