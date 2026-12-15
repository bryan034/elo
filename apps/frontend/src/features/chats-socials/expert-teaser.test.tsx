import React from 'react';
import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ExpertTeaser } from './expert-teaser';
import { TEASER_EXPERTS } from './teaser-experts';

test('teaser has 20 distinct experts, hides names and keeps the offer interactive', () => {
 expect(new Set(TEASER_EXPERTS.map(e => e.organisation)).size).toBe(20);
 const { container, getByText } = render(<ExpertTeaser><button type="button">Upgrade</button></ExpertTeaser>);
 const columns = container.querySelectorAll('.teaser-column');
 expect(columns).toHaveLength(2);
 const row = container.querySelector('.teaser-row');
 expect(row?.querySelectorAll('.network-card')).toHaveLength(40);
 container.querySelectorAll('.teaser-column, .teaser-row').forEach(window => {
  expect(window.getAttribute('aria-hidden')).toBe('true');
  expect(window.hasAttribute('inert')).toBe(true);
 });
 expect(container.querySelectorAll('.teaser-column .network-card')).toHaveLength(40);
 container.querySelectorAll('.teaser-track h3').forEach(h3 => expect(h3.classList.contains('teaser-blur')).toBe(true));
 expect(getByText('Upgrade').closest('.teaser-column, .teaser-row')).toBeNull();
});
