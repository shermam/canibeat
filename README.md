# Can I Beat

A fun play on the transitivity of chess: if I beat A, and A beat B, and B beat Magnus Carlsen,
then I can beat Magnus Carlsen.

Enter two usernames from Lichess or Chess.com and the app looks for a chain of real, rated games that links
them, all played within a period. If no chain of wins exists it shows the closest one it
found, with draws or a gap.

Live at https://shermam.github.io/canibeat/

## How it works

Everything runs in the browser against the public [Lichess API](https://lichess.org/api) and
the [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api); there
is no backend. A chain stays on one site, because accounts cannot be linked across the two.

1. The target is read first. By default the period is automatic: it goes back to the target's
   most recent loss, and at least 30 days. If nobody beat them in the period, no chain can
   exist and the app says so.
2. The search then grows two sets of players, one game download at a time: players you can
   reach through wins, and players who can reach the target. A chain exists as soon as one
   player is in both.
3. Draws count as weaker links. The chain with the fewest draws wins.

Only rated standard games count, and at most the 300 most recent games per player in the
period are read. Chess.com needs no sign-in. Signing in with Lichess is optional (OAuth with PKCE, no scopes); it fills
in your username and raises the download speed.

## Development

```bash
npm install
npm start        # dev server on http://localhost:4200
npm test         # unit tests
npm run build    # production build in dist/canibeat/browser
```

- `src/app/core/search.ts` – the chain search, independent of Lichess and of Angular
- `src/app/core/games.ts` – what both sites share, including the automatic period
- `src/app/core/lichess.ts` – Lichess's streaming game export
- `src/app/core/chesscom.ts` – Chess.com's monthly game archives
- `src/app/core/platform.ts` – the per-site settings the UI switches between
- `src/app/core/auth.ts` – Lichess sign-in
- `src/app/app.*` – the single-page UI
- `public/icons/` – the icon set, drawn in the current text colour

Pushing to `main` runs the tests and deploys to GitHub Pages
(`.github/workflows/deploy.yml`). The Pages source must be set to "GitHub Actions".
