import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    history.replaceState(null, '', '/');
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });

  it('asks about Magnus Carlsen by default, with the automatic period', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('h1')?.textContent).toContain('Can I beat Magnus Carlsen?');
    expect((page.querySelector('#them') as HTMLInputElement).value).toBe('DrNykterstein');
    expect(page.querySelector('.segments .on')?.textContent).toContain('Auto');
  });

  it('cannot search until a username is entered', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const button = page.querySelector('button[type=submit]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const input = page.querySelector('#me') as HTMLInputElement;
    input.value = 'someone';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(button.disabled).toBe(false);
  });
});

describe('App on Chess.com', () => {
  beforeEach(async () => {
    history.replaceState(null, '', '/');
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });

  it('swaps Magnus to his Chess.com account and hides sign-in', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const chesscom = [...page.querySelectorAll<HTMLButtonElement>('.platform')].find((b) =>
      b.textContent?.includes('Chess.com'),
    )!;
    chesscom.click();
    await fixture.whenStable();
    expect((page.querySelector('#them') as HTMLInputElement).value).toBe('MagnusCarlsen');
    expect(page.querySelector('h1')?.textContent).toContain('Magnus Carlsen');
    expect(page.querySelector('.text-button')).toBeNull();
    expect(chesscom.classList.contains('on')).toBe(true);
  });

  it('keeps a target the user typed when switching site', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const input = page.querySelector('#them') as HTMLInputElement;
    input.value = 'Hikaru';
    input.dispatchEvent(new Event('input'));
    [...page.querySelectorAll<HTMLButtonElement>('.platform')][1].click();
    await fixture.whenStable();
    expect(input.value).toBe('Hikaru');
  });
});

describe('App saved results', () => {
  const player = (name: string, rating: number) => ({ id: name.toLowerCase(), name, rating });
  const saved = (savedAt: number) => ({
    key: 'lichess|alice|bob|auto',
    savedAt,
    days: 42,
    progress: { players: 3, games: 500, reachable: 10, canReach: 4 },
    elapsed: 30,
    result: {
      kind: 'chain',
      games: 1,
      draws: 0,
      rows: [
        { kind: 'player', player: player('Alice', 1500), icon: 'pawn', end: true },
        {
          kind: 'link',
          link: {
            from: player('Alice', 1500),
            to: player('Bob', 2800),
            draw: false,
            url: 'https://lichess.org/abc',
            speed: 'blitz',
            at: savedAt,
          },
        },
        { kind: 'player', player: player('Bob', 2800), icon: 'king', end: true },
      ],
    },
  });
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    localStorage.clear();
    history.replaceState(null, '', '/?me=Alice&vs=Bob');
    fetchSpy = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchSpy);
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows a saved chain after a refresh without searching again', async () => {
    localStorage.setItem('canibeat.results', JSON.stringify([saved(Date.now() - 5 * 60_000)]));
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('.verdict')?.textContent).toContain('Yes.');
    expect(page.querySelector('.chain')?.textContent).toContain('Bob');
    expect(page.querySelector('.note')?.textContent).toContain('Saved result from 5 minutes ago');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('searches again when asked', async () => {
    localStorage.setItem('canibeat.results', JSON.stringify([saved(Date.now())]));
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    (page.querySelector('.inline-button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(page.querySelector('.title')?.textContent).toContain('Can Alice beat Bob?');
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('ignores saved results older than a week', async () => {
    localStorage.setItem(
      'canibeat.results',
      JSON.stringify([saved(Date.now() - 8 * 24 * 3600_000)]),
    );
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('.verdict')).toBeNull();
    expect(fetchSpy).toHaveBeenCalled();
  });
});
