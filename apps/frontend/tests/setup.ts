import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { beforeEach, afterEach } from 'vitest';

afterEach(cleanup);

beforeEach(() => {
 sessionStorage.clear(); localStorage.clear();
 localStorage.setItem('elo.access-epoch', '1');
 sessionStorage.setItem('elo.session', JSON.stringify({marker:'synthetic-session-token',epoch:'1'}));
});

if (!HTMLDialogElement.prototype.showModal) {
 HTMLDialogElement.prototype.showModal = function () { this.open = true; };
 HTMLDialogElement.prototype.close = function () { this.open = false; };
}
