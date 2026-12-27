import { DAY, Game } from './model';

export class PlayerNotFound extends Error {
  constructor(
    readonly username: string,
    site: string,
  ) {
    super(`No ${site} player called "${username}"`);
  }
}

export interface StreamOptions {
  since?: number;
  max?: number;
  signal?: AbortSignal;
  token?: string | null;
  /** Called when the site rate-limits us and we have to pause. */
  onWait?: (seconds: number) => void;
}

/**
 * Streams a player's rated standard games, newest first. `onGame` may return false to stop
 * early. Both sites want one request at a time, so callers must not run these in parallel.
 */
export type StreamGames = (
  username: string,
  onGame: (game: Game) => boolean | void,
  options?: StreamOptions,
) => Promise<void>;

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

/** Fetches a URL, pausing and retrying when the site answers 429 Too Many Requests. */
export async function fetchPolitely(
  url: string,
  init: RequestInit,
  waitSeconds: number,
  options: StreamOptions,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    const response = await fetch(url, init);
    if (response.status !== 429 || attempt >= 2) return response;
    options.onWait?.(waitSeconds);
    await sleep(waitSeconds * 1000 + 1000, options.signal);
  }
}

export async function fetchGames(
  stream: StreamGames,
  username: string,
  options: StreamOptions = {},
): Promise<Game[]> {
  const games: Game[] = [];
  await stream(username, (game) => void games.push(game), options);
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
  stream: StreamGames,
  username: string,
  options: StreamOptions & { minDays?: number; minGames?: number; cap?: number; now?: number } = {},
): Promise<TargetScan> {
  const { minDays = 30, minGames = 300, cap = 1500, now = Date.now() } = options;
  const id = username.toLowerCase();
  const scan: TargetScan = { games: [], capped: false };
  await stream(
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
