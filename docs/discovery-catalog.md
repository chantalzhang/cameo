# Discovery catalog

`catalog/creators.json` records the public Instagram profiles selected for discovery, their creative category, and curated professional roles. It spans fashion, music/audio, dance/performance, photography/film, visual art/animation, creative coding, and food. These accounts are discovery content, **not registered members or simulated match participants**.

- Categories in the manifest organize curation; they are not an API filter or a replacement for Instagram's business category.
- Curated role tags are stored in the existing creator-role junction. Apply `20261206090000_expand_creative_roles.sql` to add the broader role catalog and cross-category complement rules. `GET /catalog` exposes these roles automatically.
- Use `scripts/fetch_instagram.py` to fetch public Reel metadata, `scripts/import_instagram.py` to import saved JSON, and `scripts/tag_creator.py` to assign the manifest's roles. Keep generated metadata files under the ignored `data/` directory. Fetching through Apify incurs charges.
- Check profile identity and public availability before scraping. Account names change and namesakes may be unrelated. Use public profile bios/work to review roles; do not guess style tags or infer account ownership from a scraped username.
- Keep each post attributed to its actual owner. Skip collaboration posts owned by accounts outside the selected catalog rather than assigning them to the requested profile. Imports preserve enrichment and existing style tags.
- Store metadata and official Instagram embed URLs, not downloaded videos. Metadata availability is not proof every embed will play; check the actual browser feed and keep fallback links.

This catalog does not add TikTok/YouTube ingestion or AI video generation.

## Feed ranking enrichment

After applying the feed-ranking schema migration, set `DATABASE_URL` and `OPENROUTER_API_KEY` in the shell environment. From the repo root, run retagging before embeddings so the new primary roles are included in creator embeddings:

```sh
python3 -m scripts.retag_catalog --dry-run
python3 -m scripts.retag_catalog --apply
python3 -m scripts.embed_catalog --dry-run
python3 -m scripts.embed_catalog --apply
```

- Dry run is the default for both commands. It reads the catalog and calls OpenRouter (which may incur charges) but does not write to the database.
- Retagging sets `creators.primary_role` only for supported classifications and adds missing `creator_roles` tags without removing existing ones. Existing primary roles, including backfilled roles, are skipped unless you pass `--force`; an unsupported result still leaves the role unchanged. `CAMEO_CHAT_MODEL` overrides the default `google/gemini-3.5-flash-lite`.
- Embedding refreshes `creators.embedding` and `posts.embedding`, skipping rows with no source text. `CAMEO_EMBED_MODEL` overrides the default `openai/text-embedding-3-small`; if the selected model is rejected, the batch starts over with `openai/text-embedding-3-large`.
- Feed requests must use stored embeddings and must not call OpenRouter.
- The feed reads only the first 256 values of each stored vector, which the `text-embedding-3` models are built to allow. A model that does not keep its meaning when truncated will rank worse; re-embed the whole catalog with one model, never a mix.
- For a Greater Toronto viewer with stored vectors, the feed compares what the viewer posts with each local creator's catalog. Run the embedding job after every import, or new creators are ranked by role tags alone.
