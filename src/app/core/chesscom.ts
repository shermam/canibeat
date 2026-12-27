import { fetchPolitely, PlayerNotFound, StreamGames } from './games';
import { Game, Player } from './model';

const API = 'https://api.chess.com/pub';

function toPlayer(raw: any): Player | null {
  if (typeof raw?.username !== 'string') return null;
  return { id: raw.username.toLowerCase(), name: raw.username, rating: raw.rating };
}

/** Turns one game of a Chess.com monthly archive into a Game, or null when it should not count. */
export function parseChessComGame(raw: any): Game | null {
  if (!raw || raw.rules !== 'chess' || !raw.rated || !raw.end_time) return null;
  const white = toPlayer(raw.white);
  const black = toPlayer(raw.black);
  if (!white || !black || white.id === black.id) return null;
  // Each side carries its own result code; anything other than one side winning is a draw
  // (agreed, repetition, stalemate, insufficient, 50move, timevsinsufficient).
  const winner =
    raw.white.result === 'win' ? 'white' : raw.black.result === 'win' ? 'black' : undefined;
  return {
    id: raw.uuid ?? raw.url,
    url: raw.url,
    at: raw.end_time * 1000,
    speed: raw.time_class ?? 'rapid',
    white,
    black,
    winner,
  };
}

/** The first instant after the month a `.../games/YYYY/MM` archive URL covers. */
function monthEnd(archiveUrl: string): number {
  const match = /\/(\d{4})\/(\d{2})$/.exec(archiveUrl);
  return match ? Date.UTC(Number(match[1]), Number(match[2]), 1) : Infinity;
}

/**
 * Chess.com publishes games as one JSON file per player per month, so this walks the months
 * backwards, newest first, and stops as soon as the period or the game limit is reached.
 */
export const streamChessComGames: StreamGames = async (username, onGame, options = {}) => {
  const init: RequestInit = { signal: options.signal };
  const get = async (url: string) => {
    const response = await fetchPolitely(url, init, 20, options);
    if (response.status === 404) throw new PlayerNotFound(username, 'Chess.com');
    if (!response.ok) throw new Error(`Chess.com answered ${response.status}`);
    return response.json();
  };

  const player = encodeURIComponent(username.toLowerCase());
  const archives: string[] = (await get(`${API}/player/${player}/games/archives`)).archives ?? [];
  let remaining = options.max ?? Infinity;
  for (const archive of [...archives].reverse()) {
    if (options.since && monthEnd(archive) <= options.since) return;
    const month: any[] = (await get(archive)).games ?? [];
    // Archives list games oldest first.
    for (let i = month.length - 1; i >= 0; i--) {
      const game = parseChessComGame(month[i]);
      if (!game) continue;
      if (options.since && game.at < options.since) return;
      if (onGame(game) === false || --remaining <= 0) return;
    }
  }
};
