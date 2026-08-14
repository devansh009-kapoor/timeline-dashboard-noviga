// Centralised token storage. Swapping the storage mechanism (see NOTES.md for
// the localStorage-vs-alternatives trade-off) only ever means editing this
// file — nothing else references `localStorage` directly.

const TOKEN_KEY = "td_access_token";

export const tokenStorage = {
  get(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },
  set(token: string): void {
    localStorage.setItem(TOKEN_KEY, token);
  },
  clear(): void {
    localStorage.removeItem(TOKEN_KEY);
  },
};
