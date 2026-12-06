# Instagram demo sign-in

Instagram sign-in uses the Instagram API with Unified Login, not a typed username or scraped profile. It supports Instagram **Creator and Business accounts**. Public discovery profiles remain separate from participating CAMEO members until their owner authorizes the app.

## Setup

1. In the Meta App Dashboard, select **Manage messaging & content on Instagram → API setup with Unified login**. The app must belong to a business portfolio. Create an Instagram Login Compatible configuration and copy its Configuration ID. In Preview → Edit permissions, keep `instagram_basic` and the required `instagram_manage_messages`; remove the optional advertising, publishing, and comment permissions. CAMEO does not call Instagram messaging endpoints. Use the **Meta App ID and App Secret** from App settings → Basic, not legacy Instagram app credentials.
2. Add the demo professional accounts as app testers and accept their invitations. Standard Access supports accounts you own/manage and have added to the app; serving other accounts requires Meta's appropriate access/review.
3. Register the exact callback URL, e.g. `https://your-demo.example/auth/instagram/callback`.
4. Apply all `supabase/migrations/*.sql` in order, including the role-complement and member/session migrations. Do not reapply migrations already executed on your database.
5. Set `DATABASE_URL`, `META_APP_ID`, `META_APP_SECRET`, `INSTAGRAM_CONFIG_ID`, `INSTAGRAM_REDIRECT_URI`, and `CAMEO_APP_URL` in the backend environment. `.env` is not loaded automatically. Keep the app secret backend-only.
6. Run the API, for example: `uvicorn backend.app:app --no-access-log`. OAuth callback URLs contain short-lived authorization codes, so avoid query-string logging at the proxy too.

Use HTTPS for the demo. HTTP is accepted only for localhost development configuration; Meta still controls which callback URLs it accepts. Frontend and API must be **same-site**, such as the same origin behind a proxy or HTTPS subdomains of the same site. Unrelated frontend/API domains will not work with the SameSite=Lax session cookie. `CAMEO_APP_URL` is the fixed post-login frontend destination and its origin is the only allowed credentialed CORS origin; configure it before starting the API.

## Frontend flow

- Navigate the browser to `GET /auth/instagram/start`. Do not fetch the authorization screen with JavaScript.
- Meta's dialog offers Instagram or Facebook login (`prompt=login`) and requests the assets/permissions in the selected configuration. Select exactly **one** Instagram account; an ad account is not needed. The callback verifies a browser-bound, single-use state before exchanging the code server-side at `graph.facebook.com`. With the returned business system-user token, `/me` is not the Instagram identity: CAMEO resolves `/me/assigned_instagram_accounts` and fetches the selected account's profile. Zero or multiple shared accounts return 409 rather than silently signing in as the wrong account.
- After authorization the backend redirects to `CAMEO_APP_URL` and sets an HttpOnly session cookie. Use `credentials: "include"` on API fetches when frontend/API origins differ.
- `GET /me` returns the signed-in member ID. Existing Supabase bearer-token verification remains supported, but that alone does not create an Instagram-linked CAMEO profile.
- `GET /me/profile` returns `id`, `username`, `name`, `bio`, `profile_url`, `roles`, and `styles`. New Instagram profiles start without selected tags; the bio can be filled during onboarding.
- `GET /catalog` returns the available role/style `slug` and `label` values.
- `PATCH /me/profile` saves all four editable fields together:

  ```json
  {"name":"Demo creator","bio":"I make clothes","roles":["fashion_designer"],"styles":["streetwear"]}
  ```

  Empty arrays clear tags. Unknown slugs return 422. Instagram identity/username cannot be edited through this endpoint. Browser writes must send the configured frontend `Origin`.
- `GET /me/feed?limit=20&offset=0` uses saved roles and styles and excludes the signed-in member's own posts. Ties in profile fit are ranked by role and style tags shared with creators the member has liked, then by recency. Each post includes its `liked` state and four `recommendation` lists (`complementary_roles`, `profile_styles`, `liked_roles`, `liked_styles`) containing grounded `slug` and `label` pairs.
- After a like, the client can keep viewed posts in place and refetch the unseen feed from offset zero with repeated `exclude=<post_id>` parameters. Exclusions are applied before pagination, with up to 100 IDs per request.
- Public `GET /feed` remains available without private ranking signals. A nullable `creator.member_id` identifies whether a creator is eligible for a match.
- `POST /auth/logout` revokes the current backend session and clears its cookie. This does not revoke the app's Instagram authorization.

Sign-in imports up to three Reels found in the first 25 media items returned by Instagram. Non-Reel media is skipped; an account with no Reels can still sign in. Only metadata and official embed URLs are saved, not videos. Meta business integration access tokens are used during the callback and then discarded; reconnecting reruns authorization/import. Returning members retain their profile edits and tags, including when their Instagram username changes. Conflicting account links fail rather than transferring another member's identity.

Sessions last seven days, with only token hashes stored in PostgreSQL. OAuth states expire after ten minutes. Member/session tables have RLS enabled and no browser policies; all access is through the backend. Likes, mutual matches, private chat, and AI openers are separate features, not simulated by these routes.

## Verification

Run `python -m unittest discover -s tests -v`. Full integration tests require a **disposable** `TEST_DATABASE_URL`; they truncate tables, so never use the demo/live Supabase database. Provider responses are mocked in automated tests. A real Meta app, accepted tester invitations, and a browser authorization round trip are required to verify live sign-in.
