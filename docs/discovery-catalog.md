# Discovery catalog

`catalog/creators.json` records the public Instagram profiles selected for discovery, their creative category, and curated professional roles. It spans fashion, music/audio, dance/performance, photography/film, visual art/animation, creative coding, and food. These accounts are discovery content, **not registered members or simulated match participants**.

- Categories in the manifest organize curation; they are not an API filter or a replacement for Instagram's business category.
- Roles are stored in the existing creator-role junction. Apply `20261206090000_expand_creative_roles.sql` to add the broader role catalog and cross-category complement rules. `GET /catalog` exposes these roles automatically.
- Use `scripts/fetch_instagram.py` to fetch public Reel metadata, `scripts/import_instagram.py` to import saved JSON, and `scripts/tag_creator.py` to assign the manifest's roles. Keep generated metadata files under the ignored `data/` directory. Fetching through Apify incurs charges.
- Check profile identity and public availability before scraping. Account names change and namesakes may be unrelated. Use public profile bios/work to review roles; do not guess style tags or infer account ownership from a scraped username.
- Keep each post attributed to its actual owner. Skip collaboration posts owned by accounts outside the selected catalog rather than assigning them to the requested profile. Imports preserve enrichment and existing style tags.
- Store metadata and official Instagram embed URLs, not downloaded videos. Metadata availability is not proof every embed will play; check the actual browser feed and keep fallback links.

This catalog does not add TikTok/YouTube ingestion or AI video generation.
