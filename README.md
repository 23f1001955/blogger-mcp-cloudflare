# Blogger SEO/GEO/AEO Custom MCP Server (Cloudflare Workers)

Zero-dependency **Model Context Protocol (MCP)** server running on **Cloudflare Workers** (Streamable HTTP on `/mcp`) for **Google Blogger API v3**, with built-in **Cloudflare R2** image hosting and an **SEO + GEO + AEO** HTML + JSON-LD generator.

## Available MCP Tools (14)

| Tool | Purpose |
| :--- | :--- |
| `blogger_list_blogs` | List all blogs & `blogId`s on your Google account |
| `blogger_get_blog_by_url` | Find a blog's ID from its public URL |
| `blogger_list_posts` | List `live`, `draft`, or `scheduled` posts with filters |
| `blogger_get_post` | Fetch a single post by `post_id` or relative `path` |
| `blogger_search_posts` | Search existing posts (internal linking & dedupe) |
| `blogger_create_post` | Create a draft or live post with HTML, images, labels, schedule |
| `blogger_patch_post` | Partially update title, HTML content, labels, or publish date |
| `blogger_publish_post` | Publish a draft immediately or at a scheduled `publish_date` |
| `blogger_revert_post` | Revert a live post back to draft |
| `blogger_delete_post` | Permanently delete a post (`confirm: true` guard) |
| `blogger_list_pages` | List static Blogger pages |
| `blogger_create_page` | Create a static Blogger page |
| `blogger_upload_image` | Upload base64/URL image to Cloudflare R2 & return public URL + `<figure>` HTML |
| `blogger_build_seo_post_html` | Generate SEO + GEO + AEO HTML with `BlogPosting` + `FAQPage` JSON-LD schema |

---

## Quick Setup & Deployment

### 1. Google Cloud OAuth Credentials (Blogger API v3)
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and enable **Blogger API v3**.
2. Create an **OAuth 2.0 Client ID** (Web application) with Redirect URI:
   `http://localhost:8789/callback`
3. Run the included helper script to get your `GOOGLE_REFRESH_TOKEN`:
   ```bash
   GOOGLE_CLIENT_ID="your-client-id" \
   GOOGLE_CLIENT_SECRET="your-client-secret" \
   npm run auth:token
   ```

### 2. Deploy on Cloudflare Workers
Option A — **Cloudflare Dashboard (Git Integration — Easiest)**:
1. Open Cloudflare Dashboard → **Workers & Pages** → **Create** → **Import a repository**.
2. Select `blogger-mcp-cloudflare` and deploy (no build command needed; entry point is `src/index.js` via `wrangler.toml`).

Option B — **CLI (`wrangler`)**:
```bash
npm install
npx wrangler login
npx wrangler deploy
```

### 3. Add Worker Secrets (Cloudflare Dashboard or CLI)
```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GOOGLE_REFRESH_TOKEN
npx wrangler secret put MCP_API_KEY
```

### 4. (Optional) Enable Cloudflare R2 Image Hosting
```bash
npx wrangler r2 bucket create blogger-images
```
Uncomment `[[r2_buckets]]` and `R2_PUBLIC_BASE_URL` in `wrangler.toml`, enable Public Development URL (`r2.dev`) or attach a custom domain on the bucket, and redeploy.

### 5. Connect to Composio as a Custom MCP Server
1. Open [Composio Custom MCP](https://dashboard.composio.dev/~/org/connect/apps?add-custom-mcp=true).
2. Set the **MCP Server URL** to:
   `https://blogger-mcp-cloudflare.<your-subdomain>.workers.dev/mcp`
3. Add header `Authorization: Bearer <your-MCP_API_KEY>` (or `X-API-Key: <your-MCP_API_KEY>`).

## Run Local Tests
```bash
npm test
```
