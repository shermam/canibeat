import { Game, Link, Player } from './model';

export type GameSource = (playerId: string, signal?: AbortSignal) => Promise<Game[]>;

interface Node {
  player: Player;
  /** Number of draws on the best known path from this side's root. */
  cost: number;
  hops: number;
  parent?: string;
  link?: Link;
  done: boolean;
}

type Side = Map<string, Node>;

export interface Chain {
  links: Link[];
  draws: number;
}

/** What to show when the two sides never met: both partial chains and the rating gap between them. */
export interface NearMiss {
  fromMe: Link[];
  toTarget: Link[];
  reached: Player;
  needed: Player;
  gap: number;
}

export interface Progress {
  players: number;
  games: number;
  reachable: number;
  highest?: number;
  canReach: number;
  lowest?: number;
  current?: Player;
}

/**
 * Looks for a chain of games "me beat A, A beat B, ... beat target" by growing two sets:
 * players I can reach by wins (forward) and players who can reach the target (backward).
 * A chain exists as soon as one player is in both sets. Draws are allowed as weaker links
 * and the chain with the fewest draws wins.
 */
export class ChainSearch {
  private readonly forward: Side = new Map();
  private readonly backward: Side = new Map();
  private best?: { id: string; cost: number };
  private turn = 0;
  readonly progress: Progress = { players: 0, games: 0, reachable: 0, canReach: 0 };

  constructor(
    private readonly me: Player,
    private readonly target: Player,
    private readonly source: GameSource,
  ) {
    this.forward.set(me.id, { player: me, cost: 0, hops: 0, done: false });
    this.backward.set(target.id, { player: target, cost: 0, hops: 0, done: false });
    if (me.id === target.id) this.best = { id: me.id, cost: 0 };
  }

  /** True once a chain made only of wins has been found. */
  get solved(): boolean {
    return this.best?.cost === 0;
  }

  /** Reads one more player's games. Returns false when there is nobody left to look at. */
  async step(signal?: AbortSignal): Promise<boolean> {
    let forward = this.turn++ % 2 === 0;
    let id = this.pick(forward);
    if (!id) {
      forward = !forward;
      id = this.pick(forward);
      if (!id) return false;
    }
    const side = forward ? this.forward : this.backward;
    const node = side.get(id)!;
    this.progress.current = node.player;
    const games = await this.source(id, signal);
    node.done = true;
    this.progress.players++;
    this.progress.games += games.length;
    this.expand(forward, id, games);
    this.updateProgress();
    return true;
  }

  private expand(forward: boolean, id: string, games: Game[]): void {
    const side = forward ? this.forward : this.backward;
    const other = forward ? this.backward : this.forward;
    const node = side.get(id)!;
    for (const game of games) {
      const mine = game.white.id === id ? 'white' : game.black.id === id ? 'black' : null;
      if (!mine) continue;
      const self = game[mine];
      const opponent = game[mine === 'white' ? 'black' : 'white'];
      if (node.player.rating === undefined) node.player = { ...node.player, ...self };
      const draw = !game.winner;
      const won = game.winner === mine;
      // Forward follows my wins; backward follows my losses. Draws work both ways.
      if (!draw && won !== forward) continue;
      const cost = node.cost + (draw ? 1 : 0);
      const known = side.get(opponent.id);
      if (known && known.cost <= cost) continue;
      const link: Link = {
        from: forward ? self : opponent,
        to: forward ? opponent : self,
        draw,
        gameId: game.id,
        speed: game.speed,
        at: game.at,
      };
      // A cheaper path to an already expanded player means its neighbours need another look.
      side.set(opponent.id, {
        player: opponent,
        cost,
        hops: node.hops + 1,
        parent: id,
        link,
        done: false,
      });
      const meeting = other.get(opponent.id);
      if (meeting && (!this.best || cost + meeting.cost < this.best.cost)) {
        this.best = { id: opponent.id, cost: cost + meeting.cost };
      }
    }
  }

  /**
   * Chooses the next player to read: fewest draws first, then by rating. The backward side
   * heads for my own rating, because the players I beat cluster there and make the biggest
   * target. The forward side climbs until the backward side has come down to meet it.
   */
  private pick(forward: boolean): string | undefined {
    const side = forward ? this.forward : this.backward;
    const myRating = this.forward.get(this.me.id)!.player.rating ?? 0;
    const goal = forward ? Math.max(myRating, this.extremes().lowest ?? 4000) : myRating;
    let bestId: string | undefined;
    let bestKey = Infinity;
    for (const [id, node] of side) {
      if (node.done) continue;
      const rating = node.player.rating;
      const key = node.cost * 1e6 + (rating === undefined ? -1 : Math.abs(rating - goal));
      if (key < bestKey) {
        bestKey = key;
        bestId = id;
      }
    }
    return bestId;
  }

  private extremes(): { highest?: number; lowest?: number } {
    let highest: number | undefined;
    let lowest: number | undefined;
    for (const [id, node] of this.forward) {
      const rating = node.player.rating;
      if (id !== this.me.id && rating !== undefined && (highest === undefined || rating > highest))
        highest = rating;
    }
    for (const [id, node] of this.backward) {
      const rating = node.player.rating;
      if (
        id !== this.target.id &&
        rating !== undefined &&
        (lowest === undefined || rating < lowest)
      )
        lowest = rating;
    }
    return { highest, lowest };
  }

  private updateProgress(): void {
    const { highest, lowest } = this.extremes();
    Object.assign(this.progress, {
      reachable: this.forward.size - 1,
      canReach: this.backward.size - 1,
      highest,
      lowest,
    });
  }

  get meRating(): number | undefined {
    return this.forward.get(this.me.id)!.player.rating;
  }

  get targetRating(): number | undefined {
    return this.backward.get(this.target.id)!.player.rating;
  }

  /** Whether anybody at all beat or drew the target. Only meaningful after the target was read. */
  get targetReachable(): boolean {
    return this.backward.size > 1;
  }

  private path(side: Side, id: string): Link[] {
    const links: Link[] = [];
    for (
      let node = side.get(id);
      node?.link && node.parent !== undefined;
      node = side.get(node.parent)
    ) {
      links.push(node.link);
    }
    return links;
  }

  /** The best chain found so far, if the two sides have met. */
  chain(): Chain | undefined {
    if (!this.best) return undefined;
    const links = [
      ...this.path(this.forward, this.best.id).reverse(),
      ...this.path(this.backward, this.best.id),
    ];
    return { links, draws: this.best.cost };
  }

  /** The closest the two sides got, by rating, when they did not meet. */
  nearMiss(): NearMiss | undefined {
    const candidates = (side: Side) =>
      [...side.entries()].filter(([, node]) => node.player.rating !== undefined && node.cost === 0);
    const mine = candidates(this.forward);
    const theirs = candidates(this.backward);
    // The pair with the smallest rating gap between someone I can reach and someone who can
    // reach the target; among equals, the one with the fewest games.
    let pick: { reachedId: string; neededId: string; key: number } | undefined;
    for (const [reachedId, reached] of mine) {
      for (const [neededId, needed] of theirs) {
        const gap = Math.max(0, needed.player.rating! - reached.player.rating!);
        const key = gap * 1000 + reached.hops + needed.hops;
        if (!pick || key < pick.key) pick = { reachedId, neededId, key };
      }
    }
    if (!pick) return undefined;
    const { reachedId, neededId } = pick;
    const reached = this.forward.get(reachedId)!;
    const needed = this.backward.get(neededId)!;
    return {
      fromMe: this.path(this.forward, reachedId).reverse(),
      toTarget: this.path(this.backward, neededId),
      reached: reached.player,
      needed: needed.player,
      gap: Math.max(0, needed.player.rating! - reached.player.rating!),
    };
  }
}
