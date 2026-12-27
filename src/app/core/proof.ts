import { Link, Player } from './model';
import { PlatformId } from './platform';

/**
 * A chain packed into a URL parameter, so a shared link shows the exact games straight away
 * instead of searching again. Players and games alternate, separated by "~":
 *
 *   name.rating[.title] ~ {w|d}{speed}.{time}.{game} ~ name.rating ~ ...
 *
 * Each player appears once, with the rating shown for them in the chain (the one from the
 * game they won).
 *
 * Only characters that need no escaping in a URL are used. Everything is validated on the
 * way back in, because anyone can type anything into a link.
 */

const SPEEDS: Record<string, string> = {
  u: 'ultraBullet',
  b: 'bullet',
  z: 'blitz',
  r: 'rapid',
  c: 'classical',
  y: 'correspondence',
  d: 'daily',
};
const SPEED_CODES = Object.fromEntries(
  Object.entries(SPEEDS).map(([code, speed]) => [speed, code]),
);
const NAME = /^[A-Za-z0-9_-]{1,40}$/;
const TITLE = /^[A-Z]{1,4}$/;
const MAX_LINKS = 60;

function gameRef(url: string, site: PlatformId): string | null {
  if (site === 'lichess') {
    return /^https:\/\/lichess\.org\/([A-Za-z0-9]{8,12})$/.exec(url)?.[1] ?? null;
  }
  const match = /^https:\/\/www\.chess\.com\/game\/(live|daily)\/(\d{1,20})$/.exec(url);
  return match ? match[1][0] + match[2] : null;
}

function gameUrl(ref: string, site: PlatformId): string | null {
  if (site === 'lichess')
    return /^[A-Za-z0-9]{8,12}$/.test(ref) ? `https://lichess.org/${ref}` : null;
  const match = /^([ld])(\d{1,20})$/.exec(ref);
  return match
    ? `https://www.chess.com/game/${match[1] === 'l' ? 'live' : 'daily'}/${match[2]}`
    : null;
}

function encodePlayer(player: Player): string | null {
  if (!NAME.test(player.name)) return null;
  const parts = [player.name, String(Math.round(player.rating ?? 0))];
  if (player.title && TITLE.test(player.title)) parts.push(player.title);
  return parts.join('.');
}

function decodePlayer(text: string): Player | null {
  const [name, rating, title, extra] = text.split('.');
  if (extra !== undefined || !NAME.test(name ?? '') || !/^\d{1,4}$/.test(rating ?? '')) return null;
  if (title !== undefined && !TITLE.test(title)) return null;
  const player: Player = { id: name.toLowerCase(), name };
  if (Number(rating) > 0) player.rating = Number(rating);
  if (title) player.title = title;
  return player;
}

/** Packs a chain for a URL, or returns null if some part of it cannot be represented. */
export function encodeProof(links: Link[], site: PlatformId): string | null {
  if (!links.length || links.length > MAX_LINKS) return null;
  const parts: string[] = [];
  for (const [i, link] of links.entries()) {
    if (i > 0 && links[i - 1].to.id !== link.from.id) return null;
    const player = encodePlayer(link.from);
    const ref = gameRef(link.url, site);
    if (!player || !ref) return null;
    const speed = SPEED_CODES[link.speed] ?? 'r';
    parts.push(
      player,
      `${link.draw ? 'd' : 'w'}${speed}.${Math.floor(link.at / 1000).toString(36)}.${ref}`,
    );
  }
  const last = encodePlayer(links[links.length - 1].to);
  return last ? [...parts, last].join('~') : null;
}

/** Unpacks a chain from a URL, or returns null if it is not a well-formed chain. */
export function decodeProof(text: string, site: PlatformId): Link[] | null {
  const parts = text.split('~');
  if (parts.length < 3 || parts.length % 2 === 0 || parts.length > MAX_LINKS * 2 + 1) return null;
  const players: Player[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const player = decodePlayer(parts[i]);
    if (!player) return null;
    players.push(player);
  }
  const links: Link[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const [kind, time, ref, extra] = parts[i].split('.');
    const speed = SPEEDS[kind?.[1] ?? ''];
    const url = gameUrl(ref ?? '', site);
    const at = parseInt(time ?? '', 36) * 1000;
    if (extra !== undefined || !/^[wd][a-z]$/.test(kind ?? '') || !speed || !url) return null;
    if (!/^[0-9a-z]{1,8}$/.test(time ?? '') || !Number.isFinite(at)) return null;
    links.push({
      from: players[(i - 1) / 2],
      to: players[(i + 1) / 2],
      draw: kind[0] === 'd',
      url,
      speed,
      at,
    });
  }
  return links;
}
