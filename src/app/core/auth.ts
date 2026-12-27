import { Injectable, signal } from '@angular/core';

const LICHESS = 'https://lichess.org';
const CLIENT_ID = 'canibeat';
const TOKEN_KEY = 'canibeat.lichess.token';
const USER_KEY = 'canibeat.lichess.user';
const PKCE_KEY = 'canibeat.lichess.pkce';

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/**
 * Sign in with Lichess using OAuth with PKCE. Lichess accepts public clients without
 * registration, so no secret or backend is involved. No scopes are requested: the token only
 * identifies the player and raises the game download speed.
 */
@Injectable({ providedIn: 'root' })
export class LichessAuth {
  readonly token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  readonly username = signal<string | null>(localStorage.getItem(USER_KEY));

  private get redirectUri(): string {
    return location.origin + location.pathname;
  }

  async login(returnTo: string): Promise<void> {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const state = base64url(crypto.getRandomValues(new Uint8Array(16)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, returnTo }));
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: base64url(new Uint8Array(digest)),
      state,
    });
    location.assign(`${LICHESS}/oauth?${params}`);
  }

  /**
   * Finishes the sign-in when Lichess redirects back with a code. Returns the query string the
   * page had before signing in, or null when this page load is not a redirect from Lichess.
   */
  async completeLogin(query: URLSearchParams): Promise<string | null> {
    const stored = sessionStorage.getItem(PKCE_KEY);
    if (!stored || !(query.has('code') || query.has('error'))) return null;
    sessionStorage.removeItem(PKCE_KEY);
    const { verifier, state, returnTo } = JSON.parse(stored);
    const code = query.get('code');
    if (!code || query.get('state') !== state) return returnTo;
    try {
      const response = await fetch(`${LICHESS}/api/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          code_verifier: verifier,
          redirect_uri: this.redirectUri,
          client_id: CLIENT_ID,
        }),
      });
      if (!response.ok) return returnTo;
      const token: string = (await response.json()).access_token;
      const account = await fetch(`${LICHESS}/api/account`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const username: string | null = account.ok ? (await account.json()).username : null;
      localStorage.setItem(TOKEN_KEY, token);
      this.token.set(token);
      if (username) {
        localStorage.setItem(USER_KEY, username);
        this.username.set(username);
      }
    } catch {
      // Signing in is optional; the app works without it.
    }
    return returnTo;
  }

  logout(): void {
    const token = this.token();
    if (token) {
      void fetch(`${LICHESS}/api/token`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    this.token.set(null);
    this.username.set(null);
  }
}
