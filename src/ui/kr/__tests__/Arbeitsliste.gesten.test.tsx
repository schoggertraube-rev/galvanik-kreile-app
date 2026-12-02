import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Fallzeile } from '../design-final/Arbeitsliste';
import { setzeZeigerZurueck, simuliereZeiger } from './zeigerTesthilfe';

afterEach(() => { cleanup(); setzeZeigerZurueck(); });

it('öffnet beim Halten das Menü und trennt Wischen und Öffnen vom langen Druck', () => {
  simuliereZeiger('touch');
  const menue = vi.fn(), oeffnen = vi.fn(), links = vi.fn();
  render(<ul><Fallzeile modell={{ id: 'TEST-a', titel: 'Testzeile', menue: { label: 'Menü', symbol: null, onOeffnen: menue },
    onOeffnen: oeffnen, onWischLinks: links }} /></ul>);
  const zeile = screen.getByRole('button', { name: 'Testzeile' });
  zeile.style.setProperty('--kr-arbeit-wischweg', '35px');

  fireEvent.pointerDown(zeile, { clientX: 40 });
  act(() => { vi.advanceTimersByTime(450); });
  fireEvent.pointerUp(zeile, { clientX: 40 });
  fireEvent.click(zeile, { detail: 1 });
  expect(menue).toHaveBeenCalledTimes(1);
  expect(oeffnen).not.toHaveBeenCalled();

  fireEvent.pointerDown(zeile, { clientX: 40 });
  fireEvent.pointerMove(zeile, { clientX: 0 });
  fireEvent.pointerUp(zeile, { clientX: 0 });
  fireEvent.click(zeile, { detail: 1 });
  expect(links).toHaveBeenCalledTimes(1);
  expect(menue).toHaveBeenCalledTimes(1);
  expect(oeffnen).not.toHaveBeenCalled();

  fireEvent.pointerDown(zeile, { clientX: 40 });
  fireEvent.pointerUp(zeile, { clientX: 40 });
  fireEvent.click(zeile, { detail: 1 });
  expect(oeffnen).toHaveBeenCalledTimes(1);
});
