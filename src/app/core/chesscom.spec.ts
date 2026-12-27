import { parseChessComGame, streamChessComGames } from './chesscom';
import { didLose, fetchGames, PlayerNotFound } from './games';

const API = 'https://api.chess.com/pub/player/alice/games';

const raw = (over: Record<string, unknown> = {}) => ({
  url: 'https://www.chess.com/game/live/123',
  uuid: 'u-123',
  rated: true,
  rules: 'chess',
  time_class: 'blitz',
  end_time: 1_700_000_000,
  white: { username: 'Alice', rating: 1500, result: 'resigned' },
  black: { username: 'Bob', rating: 2700, result: 'win' },
  ...over,
});

describe('parseChessComGame', () => {
  it('reads players, ratings, the winner and the game link', () => {
    const game = parseChessComGame(raw())!;
    expect(game.white).toEqual({ id: 'alice', name: 'Alice', rating: 1500 });
    expect(game.winner).toBe('black');
    expect(game.at).toBe(1_700_000_000_000);
    expect(game.url).toBe('https://www.chess.com/game/live/123');
    expect(didLose(game, 'alice')).toBe(true);
  });

  it('treats agreed draws, repetition and stalemate as draws', () => {
    for (const result of ['agreed', 'repetition', 'stalemate', 'insufficient', '50move']) {
      const game = parseChessComGame(
        raw({
          white: { username: 'Alice', rating: 1500, result },
          black: { username: 'Bob', rating: 2700, result },
        }),
      )!;
      expect(game.winner).toBeUndefined();
    }
  });

  it('skips casual games and variants', () => {
    expect(parseChessComGame(raw({ rated: false }))).toBeNull();
    expect(parseChessComGame(raw({ rules: 'chess960' }))).toBeNull();
    expect(parseChessComGame(raw({ rules: 'bughouse' }))).toBeNull();
  });
});

describe('streamChessComGames', () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  const game = (id: string, iso: string) =>
    raw({ uuid: id, url: `https://www.chess.com/game/live/${id}`, end_time: at(iso) });
  // Archives list months oldest first, and games inside a month oldest first.
  const months: Record<string, object[]> = {
    [`${API}/2026/10`]: [
      game('oct-a', '2026-10-05T10:00:00Z'),
      game('oct-b', '2026-10-20T10:00:00Z'),
    ],
    [`${API}/2026/11`]: [
      game('nov-a', '2026-11-03T10:00:00Z'),
      game('nov-b', '2026-11-28T10:00:00Z'),
    ],
    [`${API}/2026/12`]: [
      game('dec-a', '2026-12-01T10:00:00Z'),
      game('dec-b', '2026-12-15T10:00:00Z'),
    ],
  };
  let requested: string[];

  beforeEach(() => {
    requested = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        requested.push(url);
        if (url === `${API}/archives`) return Response.json({ archives: Object.keys(months) });
        if (months[url]) return Response.json({ games: months[url] });
        return new Response('{}', { status: 404 });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const ids = async (options = {}) =>
    (await fetchGames(streamChessComGames, 'Alice', options)).map((g) => g.id);

  it('returns games newest first across months', async () => {
    expect(await ids()).toEqual(['dec-b', 'dec-a', 'nov-b', 'nov-a', 'oct-b', 'oct-a']);
  });

  it('stops at the start of the period without downloading older months', async () => {
    expect(await ids({ since: Date.parse('2026-11-10T00:00:00Z') })).toEqual([
      'dec-b',
      'dec-a',
      'nov-b',
    ]);
    expect(requested).not.toContain(`${API}/2026/10`);
  });

  it('skips months that ended before the period', async () => {
    expect(await ids({ since: Date.parse('2026-12-01T00:00:00Z') })).toEqual(['dec-b', 'dec-a']);
    expect(requested).toEqual([`${API}/archives`, `${API}/2026/12`]);
  });

  it('stops at the game limit', async () => {
    expect(await ids({ max: 3 })).toEqual(['dec-b', 'dec-a', 'nov-b']);
    expect(requested).not.toContain(`${API}/2026/10`);
  });

  it('reports an unknown player', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 })),
    );
    await expect(fetchGames(streamChessComGames, 'nobody')).rejects.toBeInstanceOf(PlayerNotFound);
  });
});
