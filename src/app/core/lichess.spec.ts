import { didLose, scanForLastLoss } from './games';
import { parseLichessGame as parseGame, streamLichessGames } from './lichess';
import { DAY } from './model';

const raw = (over: Record<string, unknown> = {}) => ({
  id: 'abc',
  rated: true,
  variant: 'standard',
  speed: 'bullet',
  status: 'mate',
  createdAt: 1000,
  winner: 'black',
  players: {
    white: { user: { id: 'alice', name: 'Alice' }, rating: 1500 },
    black: { user: { id: 'bob', name: 'Bob', title: 'GM' }, rating: 2700 },
  },
  ...over,
});

describe('parseGame', () => {
  it('reads players, ratings and the winner', () => {
    const game = parseGame(raw())!;
    expect(game.black).toEqual({ id: 'bob', name: 'Bob', title: 'GM', rating: 2700 });
    expect(game.winner).toBe('black');
    expect(game.url).toBe('https://lichess.org/abc');
    expect(didLose(game, 'alice')).toBe(true);
    expect(didLose(game, 'bob')).toBe(false);
  });

  it('skips variants, casual games, aborted games and games against the computer', () => {
    expect(parseGame(raw({ variant: 'chess960' }))).toBeNull();
    expect(parseGame(raw({ rated: false }))).toBeNull();
    expect(parseGame(raw({ status: 'aborted' }))).toBeNull();
    expect(
      parseGame(raw({ players: { white: { aiLevel: 3 }, black: raw().players.black } })),
    ).toBeNull();
  });

  it('treats a game without a winner as a draw, not a loss', () => {
    const game = parseGame(raw({ winner: undefined, status: 'draw' }))!;
    expect(didLose(game, 'alice')).toBe(false);
  });
});

describe('scanForLastLoss', () => {
  const now = 400 * DAY;
  function serve(lines: object[]) {
    const body = lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { status: 200 })),
    );
  }
  const daysAgo = (days: number, winner: 'white' | 'black') =>
    raw({ id: `d${days}`, createdAt: now - days * DAY, winner });

  afterEach(() => vi.unstubAllGlobals());

  it('goes back to the last loss when it is older than the minimum period', async () => {
    serve([
      daysAgo(40, 'white'),
      daysAgo(100, 'white'),
      daysAgo(285, 'black'),
      daysAgo(300, 'black'),
    ]);
    const scan = await scanForLastLoss(streamLichessGames, 'alice', { now, minDays: 30 });
    expect(scan.lastLossAt).toBe(now - 285 * DAY);
    expect(scan.games.map((game) => game.id)).toEqual(['d40', 'd100', 'd285']);
  });

  it('keeps reading to the minimum period after a recent loss', async () => {
    serve([daysAgo(1, 'black'), daysAgo(10, 'white'), daysAgo(31, 'white'), daysAgo(50, 'white')]);
    const scan = await scanForLastLoss(streamLichessGames, 'alice', { now, minDays: 30 });
    expect(scan.lastLossAt).toBe(now - 1 * DAY);
    expect(scan.games.map((game) => game.id)).toEqual(['d1', 'd10', 'd31']);
  });

  it('reports no loss for an unbeaten player', async () => {
    serve([daysAgo(1, 'white'), daysAgo(2, 'white')]);
    const scan = await scanForLastLoss(streamLichessGames, 'alice', { now });
    expect(scan.lastLossAt).toBeUndefined();
    expect(scan.games.length).toBe(2);
  });
});
