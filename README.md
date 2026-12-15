<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/bba89d6b-4c8e-4afa-b591-3b068278c940

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Baileys Bot Link Queue API

The Cloudflare Worker exposes a token-protected queue for a separate bot to use:

- `POST /api/bot/links` with `{ "url": "https://example.com", "sourceChatId": "...", "sourceMessageId": "..." }` queues a detected link.
- `GET /api/bot/links/pending?limit=20` returns pending links, oldest first.
- `POST /api/bot/links/{id}/sent` marks a link as sent after the bot posts it to the channel.

Send `Authorization: Bearer <BOT_API_TOKEN>` with each request. Set `BOT_API_TOKEN` as a Cloudflare Worker secret with `npx wrangler secret put BOT_API_TOKEN`; do not put it in Vercel or frontend code. Pass both source identifiers so retried message events do not enqueue the same message twice.
