# CAMEO

CAMEO is a mobile-first app for finding creative collaborators.

## Run the app

Use Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

For the installable build, run `npm run build` followed by `npm run preview`. Deploy `dist/` over HTTPS and configure the host to serve `index.html` for app routes. The service worker caches the app shell and posters. Videos are served on demand.

## Demo workflow

**Link TikTok** starts the local demo. **Link Instagram** starts real sign-in, and **Browse live feed** opens the public catalog. In **Feed**, scroll vertically between reels and tap a creator's heart to signal collaboration interest. The creator handle and platform button show the clip's context and credited source. In **Matches**, open an introduction, send a group message, or tap a creator portrait to open its trailer. The demo automatically prepares a trailer for each match. An animated ring marks trailers that are ready to watch.

The sample contains fictional profiles, group conversations, and platform attributions. [Media credits](MEDIA_CREDITS.md) list the licensed sources for the stock videos and edited trailer previews. The login illustration and fictional portraits are generated replacements for the reference images.

## Integration

- `src/data/` holds typed fixtures and media references.
- `src/state/` keeps demo state in the browser and loads signed-in data with the server session.
- `src/services/` contains the feed, account, and match API adapters. The demo trailer service serves local previews, and live matches provide their trailer status and media URL through FastAPI.
- `src/screens/` contains the routed React views. Live conversations require the match API to confirm eligibility.
