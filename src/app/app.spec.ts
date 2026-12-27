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
