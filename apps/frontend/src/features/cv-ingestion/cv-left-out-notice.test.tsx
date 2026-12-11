import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { CvLeftOutNotice } from './cv-left-out-notice';
import type { CvSummary } from './types';

const cv = (changes: Partial<CvSummary> = {}) => ({ id: 'cv-1', extraction_version: 1, status: 'ready',
 unretrieved: [{ title: 'Not extracted from your CV', items: ['Project A'] }], ...changes }) as CvSummary;

beforeEach(() => localStorage.clear());

it('lists the parts of a finished CV that could not be extracted once', () => {
 const view = render(<CvLeftOutNotice cv={cv({ display_name: 'Resume 2026' })}/>);
 const dialog = screen.getByRole('dialog', { name: 'Pip missed out these fields!' });
 expect(dialog).toHaveAccessibleDescription('Pip was unable to retrieve the following information while extracting Resume 2026. Everything else has been saved!');
 expect(dialog).toHaveTextContent('Project A');
 fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
 expect(screen.queryByRole('dialog')).toBeNull();
 view.unmount();
 render(<CvLeftOutNotice cv={cv()}/>);
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('waits for processing to finish and stays closed when nothing was left out', () => {
 render(<><CvLeftOutNotice cv={cv({ status: 'processing' })}/><CvLeftOutNotice cv={cv({ id: 'cv-2', unretrieved: [] })}/></>);
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('does not reopen after a reload even when the notice was never dismissed', () => {
 const view = render(<CvLeftOutNotice cv={cv()}/>);
 expect(screen.getByRole('dialog', { name: 'Pip missed out these fields!' })).toBeVisible();
 view.unmount();
 render(<CvLeftOutNotice cv={cv()}/>);
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens again for a new extraction of the same CV', () => {
 const view = render(<CvLeftOutNotice cv={cv()}/>);
 fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
 view.unmount();
 render(<CvLeftOutNotice cv={cv({ extraction_version: 2 })}/>);
 expect(screen.getByRole('dialog', { name: 'Pip missed out these fields!' })).toBeVisible();
});
