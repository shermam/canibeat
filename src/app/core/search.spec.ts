import { Game, Player } from './model';
import { ChainSearch } from './search';

const player = (id: string, rating: number): Player => ({ id, name: id, rating });

/** Builds a game source from "winner>loser" and "a=b" (draw) results. */
function world(ratings: Record<string, number>, results: string[]) {
  const games: Game[] = results.map((result, i) => {
    const draw = result.includes('=');
    const [a, b] = result.split(draw ? '=' : '>');
    return {
      id: `g${i}`,
      url: `https://example.org/g${i}`,
      at: 1000 - i,
      speed: 'blitz',
      white: player(a, ratings[a]),
      black: player(b, ratings[b]),
      winner: draw ? undefined : 'white',
    };
  });
  const requests: string[] = [];
  const source = async (id: string) => {
    requests.push(id);
    return games.filter((game) => game.white.id === id || game.black.id === id);
  };
  return { source, requests };
}

async function run(search: ChainSearch, limit = 50) {
  for (let i = 0; i < limit && !search.solved; i++) {
    if (!(await search.step())) break;
  }
}

const ratings = { me: 1500, a: 1700, b: 2000, c: 2400, d: 1600, magnus: 2850 };
const names = (search: ChainSearch) => {
  const links = search.chain()!.links;
  return [links[0].from.id, ...links.map((link) => link.to.id)];
};

describe('ChainSearch', () => {
  it('finds a chain of wins from me to the target', async () => {
    const { source } = world(ratings, ['me>a', 'a>b', 'b>c', 'c>magnus', 'magnus>d']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(search.solved).toBe(true);
    expect(names(search)).toEqual(['me', 'a', 'b', 'c', 'magnus']);
    expect(search.chain()!.draws).toBe(0);
  });

  it('finds a direct win', async () => {
    const { source } = world(ratings, ['me>magnus']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(names(search)).toEqual(['me', 'magnus']);
  });

  it('does not follow losses the wrong way', async () => {
    const { source } = world(ratings, ['a>me', 'a>magnus']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(search.chain()).toBeUndefined();
  });

  it('falls back to a chain with a draw when no all-wins chain exists', async () => {
    const { source } = world(ratings, ['me>a', 'a=b', 'b>magnus']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(search.solved).toBe(false);
    expect(names(search)).toEqual(['me', 'a', 'b', 'magnus']);
    expect(search.chain()!.draws).toBe(1);
    expect(search.chain()!.links[1].draw).toBe(true);
  });

  it('prefers an all-wins chain over a shorter one with a draw', async () => {
    const { source } = world(ratings, ['me=c', 'c>magnus', 'me>a', 'a>b', 'b>c']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(search.chain()!.draws).toBe(0);
    expect(names(search)).toEqual(['me', 'a', 'b', 'c', 'magnus']);
  });

  it('reports the closest the two sides got when they never meet', async () => {
    const { source } = world(ratings, ['me>a', 'a>d', 'c>magnus']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(search.chain()).toBeUndefined();
    const miss = search.nearMiss()!;
    expect(miss.reached.id).toBe('a');
    expect(miss.needed.id).toBe('c');
    expect(miss.gap).toBe(700);
    expect(miss.fromMe.map((link) => link.to.id)).toEqual(['a']);
    expect(miss.toTarget.map((link) => link.from.id)).toEqual(['c']);
  });

  it('knows when nobody beat the target', async () => {
    const { source } = world(ratings, ['me>a', 'magnus>c']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(search.targetReachable).toBe(false);
  });

  it('reads each player at most once and counts what it read', async () => {
    const { source, requests } = world(ratings, ['me>a', 'a>b', 'b>c', 'c>magnus']);
    const search = new ChainSearch(
      { id: 'me', name: 'me' },
      { id: 'magnus', name: 'magnus' },
      source,
    );
    await run(search);
    expect(new Set(requests).size).toBe(requests.length);
    expect(search.progress.players).toBe(requests.length);
  });
});
