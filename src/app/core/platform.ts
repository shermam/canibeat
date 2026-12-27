import { streamChessComGames } from './chesscom';
import { StreamGames } from './games';
import { streamLichessGames } from './lichess';

export type PlatformId = 'lichess' | 'chesscom';

export interface Platform {
  id: PlatformId;
  name: string;
  /** Who the app asks about by default: Magnus Carlsen's account on this site. */
  defaultTarget: string;
  stream: StreamGames;
  playerUrl(id: string): string;
  /** One line for the searching screen about why it takes a while. */
  pace: string;
  canSignIn: boolean;
}

export const PLATFORMS: Record<PlatformId, Platform> = {
  lichess: {
    id: 'lichess',
    name: 'Lichess',
    defaultTarget: 'DrNykterstein',
    stream: streamLichessGames,
    playerUrl: (id) => `https://lichess.org/@/${id}`,
    pace: 'Lichess lets us read about 25 games a second, one player at a time, so long chains can take a few minutes.',
    canSignIn: true,
  },
  chesscom: {
    id: 'chesscom',
    name: 'Chess.com',
    defaultTarget: 'MagnusCarlsen',
    stream: streamChessComGames,
    playerUrl: (id) => `https://www.chess.com/member/${id}`,
    pace: 'Chess.com sends a whole month of games per request, one player at a time, so long chains can take a few minutes.',
    canSignIn: false,
  },
};
