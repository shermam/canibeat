export interface Player {
  id: string;
  name: string;
  title?: string;
  rating?: number;
}

export interface Game {
  id: string;
  /** When the game was played, in epoch milliseconds. */
  at: number;
  speed: string;
  white: Player;
  black: Player;
  winner?: 'white' | 'black';
}

/** One game in a chain: `from` beat `to`, or drew with them when `draw` is set. */
export interface Link {
  from: Player;
  to: Player;
  draw: boolean;
  gameId: string;
  speed: string;
  at: number;
}

export const DAY = 24 * 60 * 60 * 1000;
