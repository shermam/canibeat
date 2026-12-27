import { Link } from './model';
import { decodeProof, encodeProof } from './proof';

const lichess: Link[] = [
  {
    from: { id: 'alice', name: 'Alice', rating: 1500 },
    to: { id: 'bo_b-2', name: 'Bo_b-2', rating: 2100 },
    draw: false,
    url: 'https://lichess.org/VWf3bknq',
    speed: 'ultraBullet',
    at: 1_796_000_000_000,
  },
  {
    from: { id: 'bo_b-2', name: 'Bo_b-2', rating: 2100 },
    to: { id: 'magnus', name: 'Magnus', title: 'GM', rating: 3200 },
    draw: true,
    url: 'https://lichess.org/RfCXnhqp',
    speed: 'blitz',
    at: 1_797_000_000_000,
  },
];

describe('proof links', () => {
  it('round-trips a Lichess chain, including draws, titles and each game', () => {
    const text = encodeProof(lichess, 'lichess')!;
    expect(text).toMatch(/^[A-Za-z0-9._~-]+$/);
    expect(decodeProof(text, 'lichess')).toEqual(lichess);
  });

  it('round-trips Chess.com live and daily games', () => {
    const chain: Link[] = [
      { ...lichess[0], url: 'https://www.chess.com/game/live/123456789012', speed: 'bullet' },
      {
        ...lichess[1],
        to: { id: 'magnus', name: 'Magnus', rating: 3200 },
        url: 'https://www.chess.com/game/daily/987',
        speed: 'daily',
      },
    ];
    expect(decodeProof(encodeProof(chain, 'chesscom')!, 'chesscom')).toEqual(chain);
  });

  it('refuses to encode a chain whose games do not connect', () => {
    expect(encodeProof([lichess[1], lichess[0]], 'lichess')).toBeNull();
  });

  it('rejects links that are not a well-formed chain', () => {
    const good = encodeProof(lichess, 'lichess')!;
    for (const bad of [
      '',
      'Alice.1500',
      'Alice.1500~wb.abc.VWf3bknq',
      good.replace('VWf3bknq', 'javascript:alert(1)'),
      good.replace('VWf3bknq', '../evil'),
      good.replace('Alice', '<script>'),
      good.replace('.1500', '.99999'),
      good + '~extra',
    ]) {
      expect(decodeProof(bad, 'lichess')).toBeNull();
    }
    // A Lichess game reference is not a valid Chess.com one.
    expect(decodeProof(good, 'chesscom')).toBeNull();
  });
});
