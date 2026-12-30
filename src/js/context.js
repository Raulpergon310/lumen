// Shared app state, filled in by app.js once a server session is live.
export const ctx = {
  api: null,
  user: null,
  server: null,
  views: [],
  play: async () => {},
  refresh: () => {},
};

// Who may change posters and other images, and identify titles: only these users, whatever device they use.
// (Jellyfin itself also asks for an administrator.)
const EDITORS = ['raul'];
export const canEditMedia = () => EDITORS.includes(String(ctx.user?.Name || '').trim().toLowerCase());
