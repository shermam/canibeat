import { DAY, Game, Player } from './model';

const API = 'https://lichess.org';
const IGNORED_STATUS = new Set([
  'created',
  'started',
  'aborted',
  'noStart',
  'unknownFinish',
  'cheat',
]);

export class PlayerNotFound extends Error {
  constructor(readonly username: string) {
    super(`No Lichess player called "${username}"`);
  }
}

export interface StreamOptions {
  since?: number;
  max?: number;
  signal?: AbortSignal;
  token?: string | null;
  /** Called when Lichess rate-limits us and we have to pause. */
  onWait?: (seconds: number) => void;
}

function toPlayer(raw: any): Player | null {
  const user = raw?.user;
  if (!user?.id) return null;
  return { id: user.id, name: user.name ?? user.id, title: user.title, rating: raw.rating };
}

/** Turns one line of Lichess's game export into a Game, or null when it should not count. */
export function parseGame(raw: any): Game | null {
  if (!raw || raw.variant !== 'standard' || !raw.rated || IGNORED_STATUS.has(raw.status))
    return null;
  const white = toPlayer(raw.players?.white);
  const black = toPlayer(raw.players?.black);
  if (!white || !black || white.id === black.id) return null;
  return { id: raw.id, at: raw.createdAt, speed: raw.speed, white, black, winner: raw.winner };
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

/**
 * Streams a player's rated games, newest first. `onGame` may return false to stop early.
 * Lichess allows one request at a time, so callers must not run these in parallel.
 */
export async function streamGames(
  username: string,
  onGame: (game: Game) => boolean | void,
  options: StreamOptions = {},
): Promise<void> {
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
    let response: Response;
    for (let attempt = 0; ; attempt++) {
      options.signal?.throwIfAborted();
      response = await fetch(url, { headers, signal: stop.signal });
      if (response.status !== 429 || attempt >= 2) break;
      options.onWait?.(60);
      await sleep(61_000, options.signal);
    }
    if (response.status === 404) throw new PlayerNotFound(username);
    if (!response.ok || !response.body) throw new Error(`Lichess answered ${response.status}`);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = (line: string): boolean => {
      if (!line.trim()) return true;
      const game = parseGame(JSON.parse(line));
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
}

export async function fetchGames(username: string, options: StreamOptions = {}): Promise<Game[]> {
  const games: Game[] = [];
  await streamGames(username, (game) => void games.push(game), options);
  return games;
}

export const didLose = (game: Game, id: string) => !!game.winner && game[game.winner].id !== id;

export interface TargetScan {
  /** Every game read, newest first. */
  games: Game[];
  lastLossAt?: number;
  /** True when the scan stopped at the cap without reaching the end of the player's history. */
  capped: boolean;
}

/**
 * Reads a player's games back in time until their most recent loss is covered and at least
 * `minDays` (or `minGames`) have been read. Used to pick the automatic period.
 */
export async function scanForLastLoss(
  username: string,
  options: StreamOptions & { minDays?: number; minGames?: number; cap?: number; now?: number } = {},
): Promise<TargetScan> {
  const { minDays = 30, minGames = 300, cap = 1500, now = Date.now() } = options;
  const id = username.toLowerCase();
  const scan: TargetScan = { games: [], capped: false };
  await streamGames(
    username,
    (game) => {
      scan.games.push(game);
      if (scan.lastLossAt === undefined && didLose(game, id)) scan.lastLossAt = game.at;
      if (scan.lastLossAt !== undefined) {
        if (minDays === 0 || game.at < now - minDays * DAY || scan.games.length >= minGames)
          return false;
      }
      if (scan.games.length >= cap) {
        scan.capped = true;
        return false;
      }
      return true;
    },
    options,
  );
  return scan;
}
