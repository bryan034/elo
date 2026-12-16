import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ChatMarkdown } from './chat-markdown';
import { SideChatMessage } from './side-chat';

it('renders Pip replies with headings, bold terms, lists and code', () => {
 render(<SideChatMessage from="pip">{'**Start with the loop.**\n\n### Next steps\n- Run `python main.py`\n- Check the output'}</SideChatMessage>);
 expect(screen.getByRole('heading', { name: 'Next steps' })).toBeVisible();
 expect(screen.getByText('Start with the loop.').tagName).toBe('STRONG');
 expect(screen.getByText('python main.py').tagName).toBe('CODE');
 expect(screen.getAllByRole('listitem')).toHaveLength(2);
});

it('keeps the user’s own words as plain text', () => {
 render(<SideChatMessage from="you">{'### not a heading'}</SideChatMessage>);
 expect(screen.queryByRole('heading')).not.toBeInTheDocument();
 expect(screen.getByText('### not a heading')).toBeVisible();
});

it('links only to elo pages and drops images and HTML', () => {
 const { container } = render(<ChatMarkdown>{'[Roadmap](/roadmap) [elsewhere](https://example.test) ![x](/x.png) <b>raw</b>'}</ChatMarkdown>);
 expect(screen.getByRole('link', { name: 'Roadmap' })).toHaveAttribute('href', '/roadmap');
 expect(screen.queryByRole('link', { name: 'elsewhere' })).not.toBeInTheDocument();
 expect(container.querySelector('img')).toBeNull();
 expect(container.querySelector('b')).toBeNull();
});
