#!/usr/bin/env node
/**
 * One-time helper to obtain a Google OAuth 2.0 refresh_token
 * with `https://www.googleapis.com/auth/blogger` scope.
 *
 * Usage:
 *   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node scripts/get_refresh_token.mjs
 */

import http from "node:http";

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const PORT = Number(process.env.OAUTH_PORT || 8789);
const REDIRECT_URI = `http://localhost:${PORT}/callback`;
const SCOPE = "https://www.googleapis.com/auth/blogger";

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error(
    "Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET environment variables."
  );
  console.error(
    "Example:\n  GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy node scripts/get_refresh_token.mjs"
  );
  process.exit(1);
}

const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.searchParams.set("client_id", CLIENT_ID);
authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", SCOPE);
authUrl.searchParams.set("access_type", "offline");
authUrl.searchParams.set("prompt", "consent");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname !== "/callback") {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (error || !code) {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end(`OAuth error: ${error || "missing code"}`);
    server.close();
    process.exit(1);
  }

  try {
    const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: "authorization_code",
      }).toString(),
    });
    const tokens = await tokenResp.json();

    if (!tokenResp.ok || !tokens.refresh_token) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify(tokens, null, 2));
      console.error("Failed to obtain refresh_token:", tokens);
      server.close();
      process.exit(1);
    }

    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Success! Refresh token printed in your terminal. You can close this tab.");

    console.log("\n=== GOOGLE_REFRESH_TOKEN ===");
    console.log(tokens.refresh_token);
    console.log("============================\n");
    console.log("Save this secret in Cloudflare:");
    console.log("  npx wrangler secret put GOOGLE_REFRESH_TOKEN");
    server.close();
  } catch (err) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end(String(err));
    console.error(err);
    server.close();
    process.exit(1);
  }
});

server.listen(PORT, () => {
  console.log("1. Ensure this Redirect URI is added to your Google OAuth Client:");
  console.log(`   ${REDIRECT_URI}\n`);
  console.log("2. Open this URL in your browser and authorize Blogger access:");
  console.log(`   ${authUrl.toString()}\n`);
  console.log(`Waiting for OAuth callback on port ${PORT}...`);
});
