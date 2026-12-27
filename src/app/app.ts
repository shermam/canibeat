import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { LichessAuth } from './core/auth';
import { didLose, fetchGames, PlayerNotFound, scanForLastLoss } from './core/games';
import { DAY, Game, Link, Player } from './core/model';
import { decodeProof, encodeProof } from './core/proof';
import { ChainSearch, NearMiss, Progress } from './core/search';
import { Platform, PlatformId, PLATFORMS } from './core/platform';
import { Ad } from './ad';
import { Icon } from './icon';

export type Period = 'auto' | 30 | 90 | 365;

const GAMES_PER_PLAYER = 300;
const PLAYERS_PER_ROUND = 60;
const MIN_AUTO_DAYS = 30;
const THEME_KEY = 'canibeat.theme';
const RESULTS_KEY = 'canibeat.results';
const RESULTS_KEPT = 20;
const RESULT_MAX_AGE = 7 * DAY;

type Row =
  | { kind: 'player'; player: Player; icon: string; end: boolean }
  | { kind: 'link'; link: Link }
  | { kind: 'gap'; gap: number };

type Result =
  | { kind: 'chain'; rows: Row[]; games: number; draws: number }
  | { kind: 'gap'; rows: Row[]; gap: number }
  | { kind: 'nobody'; gamesInPeriod: number; lastLossAt?: number; scanned: number }
  | { kind: 'error'; message: string };

/** A finished search as kept in the browser, so a refresh does not have to search again. */
interface SavedResult {
  key: string;
  savedAt: number;
  result: Result;
  days: number | null;
  progress: Progress | null;
  elapsed: number;
}

function loadSaved(): SavedResult[] {
  try {
    const saved = JSON.parse(localStorage.getItem(RESULTS_KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function playerRows(links: Link[], fallback: Player, first: string, last: string): Row[] {
  if (!links.length) return [{ kind: 'player', player: fallback, icon: first || last, end: true }];
  const rows: Row[] = [];
  links.forEach((link, i) => {
    rows.push({
      kind: 'player',
      player: link.from,
      icon: i === 0 && first ? first : 'knight',
      end: i === 0 && !!first,
    });
    rows.push({ kind: 'link', link });
  });
  rows.push({
    kind: 'player',
    player: links[links.length - 1].to,
    icon: last || 'knight',
    end: !!last,
  });
  return rows;
}

@Component({
  selector: 'app-root',
  imports: [Ad, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly auth = inject(LichessAuth);

  protected readonly me = signal('');
  protected readonly platform = signal<Platform>(PLATFORMS.lichess);
  protected readonly platforms = Object.values(PLATFORMS);
  protected readonly target = signal(PLATFORMS.lichess.defaultTarget);
  protected readonly period = signal<Period>('auto');
  protected readonly periods: { value: Period; label: string }[] = [
    { value: 'auto', label: 'Auto' },
    { value: 30, label: '30 days' },
    { value: 90, label: '90 days' },
    { value: 365, label: '1 year' },
  ];

  protected readonly phase = signal<'ask' | 'searching' | 'done'>('ask');
  protected readonly status = signal('');
  protected readonly progress = signal<Progress | null>(null);
  protected readonly ratings = signal<{ me?: number; target?: number }>({});
  protected readonly elapsed = signal(0);
  protected readonly days = signal<number | null>(null);
  protected readonly result = signal<Result | null>(null);
  protected readonly notice = signal('');
  /** When the result on screen was found, if it came from the browser's saved results. */
  protected readonly savedAt = signal<number | null>(null);
  /** True when the chain on screen was read from a shared link, not found by a search here. */
  protected readonly shared = signal(false);
  protected readonly dark = signal(this.initialDark());

  protected readonly isDefaultTarget = computed(
    () => this.target().trim().toLowerCase() === this.platform().defaultTarget.toLowerCase(),
  );
  protected readonly canSearch = computed(() => !!this.me().trim() && !!this.target().trim());
  protected readonly gap = computed(() => {
    const p = this.progress();
    return p?.highest !== undefined && p.lowest !== undefined
      ? Math.max(0, p.lowest - p.highest)
      : null;
  });
  protected readonly elapsedLabel = computed(() => {
    const s = this.elapsed();
    return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
  });
  protected readonly periodLabel = computed(() => {
    const d = this.days();
    return d === null ? '' : d === 1 ? '1 day' : `${d} days`;
  });

  private search?: ChainSearch;
  private abort?: AbortController;
  private stopRequested = false;
  private budget = 0;
  private timer?: ReturnType<typeof setInterval>;
  private readonly dateFormat = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
  });
  private readonly oldDateFormat = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  constructor() {
    void this.init();
  }

  private async init(): Promise<void> {
    let query = new URLSearchParams(location.search);
    const returnTo = await this.auth.completeLogin(query);
    if (returnTo !== null) {
      query = new URLSearchParams(returnTo);
      history.replaceState(null, '', location.pathname + (returnTo ? `?${returnTo}` : ''));
    }
    const days = Number(query.get('days'));
    this.me.set(
      query.get('me') ?? (query.get('site') === 'chesscom' ? '' : this.auth.username()) ?? '',
    );
    const platform = query.get('site') === 'chesscom' ? PLATFORMS.chesscom : PLATFORMS.lichess;
    this.platform.set(platform);
    this.target.set(query.get('vs') ?? platform.defaultTarget);
    this.period.set(days === 30 || days === 90 || days === 365 ? days : 'auto');
    if (!query.get('me') || !query.get('vs')) return;
    const proof = query.get('proof');
    const links = proof ? decodeProof(proof, platform.id) : null;
    if (links && this.showShared(links, Number(query.get('span')))) return;
    void this.run();
  }

  // --- theme -------------------------------------------------------------------------------

  private initialDark(): boolean {
    const saved = document.documentElement.dataset['theme'];
    return saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  }

  protected toggleTheme(): void {
    const dark = !this.dark();
    this.dark.set(dark);
    const theme = dark ? 'dark' : 'light';
    document.documentElement.dataset['theme'] = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Private browsing: the choice just will not be remembered.
    }
  }

  // --- sign in -----------------------------------------------------------------------------

  protected signIn(): void {
    void this.auth.login(this.queryString());
  }

  /** Switches site, swapping Magnus's account on one site for his account on the other. */
  protected setPlatform(id: PlatformId): void {
    const next = PLATFORMS[id];
    if (!this.target().trim() || this.isDefaultTarget()) this.target.set(next.defaultTarget);
    this.platform.set(next);
  }

  protected signOut(): void {
    this.auth.logout();
  }

  // --- searching ---------------------------------------------------------------------------

  private queryString(): string {
    const params = new URLSearchParams();
    if (this.platform().id !== 'lichess') params.set('site', this.platform().id);
    if (this.me().trim()) params.set('me', this.me().trim());
    if (this.target().trim()) params.set('vs', this.target().trim());
    if (this.period() !== 'auto') params.set('days', String(this.period()));
    return params.toString();
  }

  /** Puts the search, and the chain itself when there is one, in the address bar for sharing. */
  private syncUrl(): void {
    let query = this.queryString();
    const result = this.result();
    if (result?.kind === 'chain') {
      const links = result.rows.flatMap((row) => (row.kind === 'link' ? [row.link] : []));
      const proof = encodeProof(links, this.platform().id);
      // The proof only uses URL-safe characters, so it is appended as is to keep the link short.
      if (proof) query += `${this.days() ? `&span=${this.days()}` : ''}&proof=${proof}`;
    }
    history.replaceState(null, '', `${location.pathname}?${query}`);
  }

  /** Shows a chain that arrived in a shared link, if it really runs from `me` to the target. */
  private showShared(links: Link[], span: number): boolean {
    const me = this.me().trim().toLowerCase();
    const target = this.target().trim().toLowerCase();
    if (links[0].from.id !== me || links[links.length - 1].to.id !== target) return false;
    this.days.set(Number.isInteger(span) && span > 0 && span < 100_000 ? span : null);
    this.progress.set(null);
    this.result.set({
      kind: 'chain',
      rows: playerRows(links, links[0].from, 'pawn', 'king'),
      games: links.length,
      draws: links.filter((link) => link.draw).length,
    });
    this.shared.set(true);
    this.phase.set('done');
    return true;
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.canSearch()) void this.run();
  }

  protected runWith(period: Period): void {
    this.period.set(period);
    void this.run();
  }

  /** Starts a new search from the form values. */
  protected async run(fresh = false): Promise<void> {
    const meName = this.me().trim();
    const targetName = this.target().trim();
    const site = this.platform();
    if (!fresh && this.restore()) return;
    history.replaceState(null, '', `${location.pathname}?${this.queryString()}`);
    this.search = undefined;
    this.budget = 0;
    this.begin();
    this.progress.set(null);
    this.ratings.set({});
    this.days.set(this.period() === 'auto' ? null : (this.period() as number));

    if (meName.toLowerCase() === targetName.toLowerCase()) {
      return this.finish({
        kind: 'error',
        message: 'That is the same player twice. Pick someone else to beat.',
      });
    }

    const signal = this.abort!.signal;
    const options = {
      signal,
      token: site.canSignIn ? this.auth.token() : null,
      onWait: () => this.status.set(`${site.name} asked us to slow down. Waiting a moment…`),
    };
    const now = Date.now();
    const cache = new Map<string, Game[]>();
    const targetId = targetName.toLowerCase();
    const meId = meName.toLowerCase();

    try {
      // 1. The target first: if nobody beat them in the period, there is nothing to search for.
      let since: number;
      let targetGames: Game[];
      if (this.period() === 'auto') {
        this.status.set(`Looking for ${targetName}'s last loss…`);
        const scan = await scanForLastLoss(site.stream, targetName, {
          ...options,
          minDays: MIN_AUTO_DAYS,
          minGames: GAMES_PER_PLAYER,
          now,
        });
        if (scan.lastLossAt === undefined) {
          return this.finish({
            kind: 'nobody',
            gamesInPeriod: scan.games.length,
            scanned: scan.games.length,
          });
        }
        since = Math.min(now - MIN_AUTO_DAYS * DAY, scan.lastLossAt - 60_000);
        targetGames = scan.games.filter((game) => game.at >= since);
        this.days.set(Math.ceil((now - since) / DAY));
      } else {
        since = now - (this.period() as number) * DAY;
        this.status.set(`Reading ${targetName}'s games…`);
        targetGames = await fetchGames(site.stream, targetName, {
          ...options,
          since,
          max: GAMES_PER_PLAYER,
        });
        if (!targetGames.some((game) => !game.winner || didLose(game, targetId))) {
          this.status.set(`Looking for ${targetName}'s last loss…`);
          const scan = await scanForLastLoss(site.stream, targetName, {
            ...options,
            minDays: 0,
            now,
          });
          return this.finish({
            kind: 'nobody',
            gamesInPeriod: targetGames.length,
            lastLossAt: scan.lastLossAt,
            scanned: scan.games.length,
          });
        }
      }
      cache.set(targetId, targetGames);

      // 2. Me: fails early on a mistyped name.
      this.status.set(`Reading ${meName}'s games…`);
      cache.set(
        meId,
        await fetchGames(site.stream, meName, { ...options, since, max: GAMES_PER_PLAYER }),
      );

      this.search = new ChainSearch(
        { id: meId, name: meName },
        { id: targetId, name: targetName },
        async (id, stepSignal) => {
          const cached = cache.get(id);
          if (cached) return cached;
          try {
            const games = await fetchGames(site.stream, id, {
              ...options,
              signal: stepSignal,
              since,
              max: GAMES_PER_PLAYER,
            });
            cache.set(id, games);
            return games;
          } catch (error) {
            if (error instanceof PlayerNotFound) return [];
            throw error;
          }
        },
      );
    } catch (error) {
      return this.fail(error);
    }
    await this.loop();
  }

  /** Looks at another round of players with the current search. */
  protected async keepSearching(): Promise<void> {
    // A result restored after a refresh has no search in memory to carry on from.
    if (!this.search) return this.run(true);
    this.begin();
    await this.loop();
  }

  protected stop(): void {
    this.stopRequested = true;
    this.abort?.abort();
  }

  protected reset(): void {
    this.stop();
    this.phase.set('ask');
    this.result.set(null);
    this.notice.set('');
    this.shared.set(false);
    this.syncUrl();
  }

  private begin(): void {
    this.abort = new AbortController();
    this.stopRequested = false;
    this.result.set(null);
    this.notice.set('');
    this.savedAt.set(null);
    this.shared.set(false);
    this.phase.set('searching');
    // A new search starts the clock at zero; "keep searching" carries on from where it stopped.
    if (!this.search) this.elapsed.set(0);
    const started = Date.now() - this.elapsed() * 1000;
    clearInterval(this.timer);
    this.timer = setInterval(
      () => this.elapsed.set(Math.round((Date.now() - started) / 1000)),
      1000,
    );
  }

  private async loop(): Promise<void> {
    const search = this.search!;
    this.budget += PLAYERS_PER_ROUND;
    try {
      while (!this.stopRequested && !search.solved && search.progress.players < this.budget) {
        const more = await search.step(this.abort!.signal);
        this.progress.set({ ...search.progress });
        this.ratings.set({ me: search.meRating, target: search.targetRating });
        const current = search.progress.current;
        if (current) this.status.set(`Read the games of ${current.name}…`);
        if (!more) break;
      }
    } catch (error) {
      if (!this.stopRequested) return this.fail(error);
    }
    this.finish(this.summarise(search));
  }

  private summarise(search: ChainSearch): Result {
    const me: Player = {
      id: this.me().trim().toLowerCase(),
      name: this.me().trim(),
      rating: search.meRating,
    };
    const target: Player = {
      id: this.target().trim().toLowerCase(),
      name: this.target().trim(),
      rating: search.targetRating,
    };
    const chain = search.chain();
    if (chain) {
      return {
        kind: 'chain',
        rows: playerRows(chain.links, me, 'pawn', 'king'),
        games: chain.links.length,
        draws: chain.draws,
      };
    }
    const miss: NearMiss | undefined = search.nearMiss();
    if (!miss) {
      return {
        kind: 'error',
        message: `${me.name} has no rated games in this period, so there is nothing to build a chain from.`,
      };
    }
    return {
      kind: 'gap',
      gap: miss.gap,
      rows: [
        ...playerRows(miss.fromMe, me, 'pawn', ''),
        { kind: 'gap', gap: miss.gap },
        ...playerRows(miss.toTarget, target, '', 'king'),
      ],
    };
  }

  private fail(error: unknown): void {
    if (this.stopRequested) return this.finish(this.search ? this.summarise(this.search) : null);
    const message =
      error instanceof PlayerNotFound
        ? `${error.message}. Check the spelling and try again.`
        : `Could not reach ${this.platform().name}. Check your connection and try again.`;
    this.finish({ kind: 'error', message });
  }

  private finish(result: Result | null): void {
    clearInterval(this.timer);
    this.result.set(result);
    this.phase.set(result ? 'done' : 'ask');
    if (result && result.kind !== 'error') {
      this.save(result);
      this.syncUrl();
    }
  }

  // --- saved results -----------------------------------------------------------------------

  /** Identifies a search: site, both players and the period. */
  private searchKey(): string {
    return [
      this.platform().id,
      this.me().trim().toLowerCase(),
      this.target().trim().toLowerCase(),
      this.period(),
    ].join('|');
  }

  private save(result: Result): void {
    const key = this.searchKey();
    const entry: SavedResult = {
      key,
      savedAt: Date.now(),
      result,
      days: this.days(),
      progress: this.progress(),
      elapsed: this.elapsed(),
    };
    const others = loadSaved().filter((saved) => saved.key !== key);
    try {
      localStorage.setItem(RESULTS_KEY, JSON.stringify([entry, ...others].slice(0, RESULTS_KEPT)));
    } catch {
      // Storage is full or unavailable: the result just will not survive a refresh.
    }
  }

  /** Shows the saved result for the current search, if there is a recent one. */
  private restore(): boolean {
    const key = this.searchKey();
    const saved = loadSaved().find(
      (entry) => entry.key === key && Date.now() - entry.savedAt < RESULT_MAX_AGE,
    );
    if (!saved) return false;
    this.stop();
    clearInterval(this.timer);
    this.search = undefined;
    this.days.set(saved.days);
    this.progress.set(saved.progress);
    this.elapsed.set(saved.elapsed);
    this.notice.set('');
    this.result.set(saved.result);
    this.savedAt.set(saved.savedAt);
    this.shared.set(false);
    this.phase.set('done');
    this.syncUrl();
    return true;
  }

  protected ago(at: number): string {
    const minutes = Math.floor((Date.now() - at) / 60_000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${this.plural(minutes, 'minute')} ago`;
    const hours = Math.floor(minutes / 60);
    return hours < 24
      ? `${this.plural(hours, 'hour')} ago`
      : `${this.plural(Math.floor(hours / 24), 'day')} ago`;
  }

  // --- presentation ------------------------------------------------------------------------

  protected speedIcon(speed: string): string {
    return speed === 'bullet' || speed === 'ultraBullet'
      ? 'bullet'
      : speed === 'blitz'
        ? 'blitz'
        : 'rapid';
  }

  protected gameLabel(link: Link): string {
    const speed = link.speed.charAt(0).toUpperCase() + link.speed.slice(1);
    const format = Date.now() - link.at > 300 * DAY ? this.oldDateFormat : this.dateFormat;
    return `${speed} · ${format.format(link.at)}`;
  }

  protected daysAgo(at: number): string {
    const days = Math.floor((Date.now() - at) / DAY);
    return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  }

  protected plural(count: number, word: string): string {
    return `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;
  }

  protected async share(): Promise<void> {
    const url = location.href;
    const text = `${this.me().trim()} can beat ${this.target().trim()}. Here is the chain of games that proves it.`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Can I Beat', text, url });
      } else {
        await navigator.clipboard.writeText(url);
        this.notice.set('Link copied.');
      }
    } catch {
      // The share sheet was dismissed.
    }
  }
}
