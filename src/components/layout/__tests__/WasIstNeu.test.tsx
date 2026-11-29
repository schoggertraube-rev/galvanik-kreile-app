import {act,cleanup,fireEvent,render as renderWithoutRoot,screen,within} from '@testing-library/react';
import type {ReactElement} from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {WasIstNeu} from '../WasIstNeu';
import hauptEintraege from '@/content/was-ist-neu.json';
import bau2Eintraege from '@/content/was-ist-neu-bau2.json';

const entries = [...hauptEintraege, ...bau2Eintraege];
const newestEntry = entries.reduce((newest, entry) => (
  entry.datum > newest.datum || (entry.datum === newest.datum && entry.pr > newest.pr) ? entry : newest
));

beforeEach(()=>{localStorage.clear();vi.stubGlobal('matchMedia',vi.fn(()=>({matches:true,addEventListener:()=>{},removeEventListener:()=>{}} as unknown as MediaQueryList)));});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});
const props={loginHandle:'synthetic-public-login-A',geraet:'desktop' as const,onNavigate:vi.fn(()=>true)};
const render=(element:ReactElement)=>renderWithoutRoot(<div className="kr-app">{element}</div>);
describe('AP-NEU P52 reading marker and real navigation boundary',()=>{
 it('keeps one login reading marker separate from another and shows newest entries first',()=>{
  const first=render(<WasIstNeu {...props}/>);expect(screen.getByRole('button',{name:/Was ist neu/})).toHaveTextContent(String(entries.length));
  fireEvent.click(screen.getByRole('button',{name:/Was ist neu/}));expect(screen.getByRole('dialog',{name:'Was ist neu'})).toBeVisible();
  expect(screen.getByRole('dialog')).toHaveAttribute('open');
  expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal','true');
  expect(screen.getByRole('dialog').closest('.kr-app')).toBe(first.container.firstElementChild);
  expect(document.body.querySelectorAll('.kr-app')).toHaveLength(1);
  expect(screen.getByRole('button',{name:/^Was ist neu(?: · \d+ ungelesen)?$/})).not.toHaveTextContent(String(entries.length));
  const headings=within(screen.getByRole('dialog')).getAllByRole('heading',{level:3});
  const newestDate=new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(newestEntry.datum+'T12:00:00Z'));
  expect(headings[0].textContent).toBe(newestDate);
  expect(headings.map(heading=>heading.textContent).join(' ')).not.toContain('#');
  expect(headings).toHaveLength(new Set(entries.map(entry=>entry.datum)).size);
  const newestSection=headings[0].closest('section')!;
  expect(within(newestSection).getAllByRole('button')).toHaveLength(
   entries.filter(entry=>entry.datum===newestEntry.datum).flatMap(entry=>entry.punkte).length);
  const marker=localStorage.getItem('kreile:was-ist-neu:synthetic-public-login-A');expect(marker).toBeTruthy();first.unmount();
  render(<WasIstNeu {...props} loginHandle="synthetic-public-login-B"/>);expect(screen.getByRole('button',{name:/Was ist neu/})).toHaveTextContent(String(entries.length));
  expect(localStorage.getItem('kreile:was-ist-neu:synthetic-public-login-B')).toBeNull();
 });
 it('gibt den Fokus an den angetippten Knopf zurück, wenn der Browser ihn nicht fokussiert hat',()=>{
  render(<><button type="button">TEST vorheriger Fokus</button><WasIstNeu {...props} geraet="handy"/></>);
  const vorher=screen.getByRole('button',{name:'TEST vorheriger Fokus'});
  const oeffner=screen.getByRole('button',{name:/^Was ist neu/});
  expect(oeffner).toHaveTextContent('Was ist neu');
  vorher.focus();
  expect(vorher).toHaveFocus();
  fireEvent.click(oeffner);
  const dialog=screen.getByRole('dialog',{name:'Was ist neu'});
  fireEvent.click(within(dialog).getAllByRole('button',{name:/^Schließen$/}).at(-1)!);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(oeffner).toHaveFocus();
 });
 it('uses the canonical requested target and closes after navigation, while an unavailable future target stays visible',()=>{
  const navigate=vi.fn(()=>false);render(<WasIstNeu {...props} onNavigate={navigate}/>);fireEvent.click(screen.getByRole('button',{name:/Was ist neu/}));
  fireEvent.click(screen.getByRole('button',{name:/Vorschau: Nachrichten lassen/}));expect(navigate).toHaveBeenCalledWith('/nachrichten');
  expect(screen.getByText('Diese Neuerung ist bei dir noch nicht eingeschaltet.')).toBeVisible();expect(screen.getByRole('dialog')).toBeVisible();
  navigate.mockReturnValue(true);fireEvent.click(screen.getByRole('button',{name:/Vorschau: Nachrichten lassen/}));expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('keeps the header usable with blocked storage and counts only the last seven days',()=>{
  const newest=Date.parse(newestEntry.datum+'T12:00:00Z');
  vi.useFakeTimers();vi.setSystemTime(new Date(newest+8*24*60*60*1000));
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw new DOMException('blocked','SecurityError');});
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new DOMException('blocked','SecurityError');});
  const warning=vi.spyOn(console,'warn').mockImplementation(()=>{});
  render(<WasIstNeu {...props} geraet="handy"/>);const trigger=screen.getByRole('button',{name:'Was ist neu'});expect(trigger).toBeEnabled();expect(trigger).not.toHaveTextContent(/\d/);
  fireEvent.click(trigger);expect(screen.getByRole('dialog')).toBeVisible();expect(screen.getByText('In den letzten sieben Tagen gibt es keine neuen Einträge.')).toBeVisible();expect(screen.queryByRole('heading',{level:3})).toBeNull();expect(warning).toHaveBeenCalledWith('[WHAT_NEW_STORAGE_WRITE_FAILED]',expect.any(Object));
 });
 it('handles a write-only storage failure without repeating unread entries during this visit',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-04T12:00:00Z'));
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new DOMException('full','QuotaExceededError');});
  vi.spyOn(console,'warn').mockImplementation(()=>{});render(<WasIstNeu {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:/Was ist neu/}));
  expect(screen.getByRole('button',{name:'Was ist neu'})).not.toHaveTextContent(/\d/);
  expect(screen.getByRole('dialog')).toBeVisible();expect(localStorage.getItem('kreile:was-ist-neu:synthetic-public-login-A')).toBeNull();
 });
 it('observes storage clearing and restores unread entries without any server write',()=>{
  render(<WasIstNeu {...props}/>);fireEvent.click(screen.getByRole('button',{name:/Was ist neu/}));
  expect(screen.queryByText(String(entries.length),{selector:'[data-spec-id="app.was-ist-neu.anzahl"]'})).toBeNull();
  act(()=>{localStorage.clear();window.dispatchEvent(new StorageEvent('storage',{key:null}));});
  expect(screen.getByRole('button',{name:/^Was ist neu(?: · \d+ ungelesen)?$/})).toHaveTextContent(String(entries.length));
 });
});
