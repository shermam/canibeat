import { fetchPolitely, PlayerNotFound, StreamGames } from './games';
import { Game, Player } from './model';

const API = 'https://lichess.org';
const IGNORED_STATUS = new Set([
  'created',
  'started',
  'aborted',
  'noStart',
  'unknownFinish',
  'cheat',
]);

function toPlayer(raw: any): Player | null {
  const user = raw?.user;
  if (!user?.id) return null;
  return { id: user.id, name: user.name ?? user.id, title: user.title, rating: raw.rating };
}

/** Turns one line of Lichess's game export into a Game, or null when it should not count. */
export function parseLichessGame(raw: any): Game | null {
  if (!raw || raw.variant !== 'standard' || !raw.rated || IGNORED_STATUS.has(raw.status))
    return null;
  const white = toPlayer(raw.players?.white);
  const black = toPlayer(raw.players?.black);
  if (!white || !black || white.id === black.id) return null;
  return {
    id: raw.id,
    url: `${API}/${raw.id}`,
    at: raw.createdAt,
    speed: raw.speed,
    white,
    black,
    winner: raw.winner,
  };
}

/** Streams the NDJSON game export, which arrives at about 25 games a second. */
export const streamLichessGames: StreamGames = async (username, onGame, options = {}) => {
  const params = new URLSearchParams({ rated: 'true', moves: 'false' });
  if (options.since) params.set('since', String(Math.floor(options.since)));
  if (options.max) params.set('max', String(options.max));
  const headers: Record<string, string> = { Accept: 'application/x-ndjson' };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  const url = `${API}/api/games/user/${encodeURIComponent(username)}?${params}`;

  const stop = new AbortController();
  const onAbort = () => stop.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', onAbort);
  try {
    const response = await fetchPolitely(url, { headers, signal: stop.signal }, 60, options);
    if (response.status === 404) throw new PlayerNotFound(username, 'Lichess');
    if (!response.ok || !response.body) throw new Error(`Lichess answered ${response.status}`);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = (line: string): boolean => {
      if (!line.trim()) return true;
      const game = parseLichessGame(JSON.parse(line));
      return !game || onGame(game) !== false;
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!handle(line)) {
          await reader.cancel();
          return;
        }
      }
    }
    handle(buffer);
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    stop.abort();
  }
};
