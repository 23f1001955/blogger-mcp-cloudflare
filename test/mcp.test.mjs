import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest, TOOLS } from "../src/index.js";

test("GET /health returns server status and tool count", async () => {
  const req = new Request("https://blogger-mcp.workers.dev/health");
  const res = await handleRequest(req, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "ok");
  assert.equal(body.tools_count, TOOLS.length);
  assert.equal(body.mcp_endpoint, "https://blogger-mcp.workers.dev/mcp");
});

test("POST /mcp rejects unauthorized requests when MCP_API_KEY is set", async () => {
  const req = new Request("https://blogger-mcp.workers.dev/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
  });
  const res = await handleRequest(req, { MCP_API_KEY: "top-secret" });
  assert.equal(res.status, 401);
});

test("POST /mcp initialize and tools/list succeed with Bearer auth", async () => {
  const env = { MCP_API_KEY: "top-secret" };
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer top-secret",
  };

  const initRes = await handleRequest(
    new Request("https://blogger-mcp.workers.dev/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    }),
    env
  );
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.result.serverInfo.name, "blogger-seo-mcp");

  const listRes = await handleRequest(
    new Request("https://blogger-mcp.workers.dev/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    }),
    env
  );
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.result.tools.length, 14);
});

test("blogger_build_seo_post_html generates SEO/GEO/AEO HTML with JSON-LD", async () => {
  const req = new Request("https://blogger-mcp.workers.dev/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "blogger_build_seo_post_html",
        arguments: {
          title: "Best AI Blogging Workflow 2026",
          direct_answer:
            "Use Blogger API v3 with Cloudflare R2 image hosting and embedded JSON-LD schema for fast SEO, GEO, and AEO indexing.",
          author_name: "Kundan Kumar",
          featured_image: {
            url: "https://cdn.example.com/hero.webp",
            alt: "AI Blogging Workflow Diagram",
            caption: "End-to-end automated Blogger pipeline",
          },
          sections: [
            {
              heading: "How It Works",
              answer_first: "Connect Blogger API v3 through a Cloudflare Worker MCP.",
              bullets: ["Draft creation", "R2 image hosting", "FAQ schema"],
            },
          ],
          faqs: [
            {
              question: "Does Blogger API v3 support direct image uploads?",
              answer: "No, host images on Cloudflare R2 and embed HTTPS URLs.",
            },
          ],
        },
      },
    }),
  });

  const res = await handleRequest(req, {});
  const json = await res.json();
  assert.equal(json.result.isError, false);
  const payload = JSON.parse(json.result.content[0].text);
  assert.ok(payload.html.includes("application/ld+json"));
  assert.ok(payload.html.includes("BlogPosting"));
  assert.ok(payload.html.includes("FAQPage"));
  assert.ok(payload.html.includes("https://cdn.example.com/hero.webp"));
});

test("blogger_create_post calls Blogger API v3 with mocked fetch", async () => {
  let capturedUrl = "";
  let capturedMethod = "";
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedMethod = init.method;
    return new Response(
      JSON.stringify({
        id: "99999",
        title: "Test Post",
        status: "DRAFT",
        url: "https://example.blogspot.com/2026/12/test-post.html",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const req = new Request("https://blogger-mcp.workers.dev/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "blogger_create_post",
        arguments: {
          blog_id: "123456",
          title: "Test Post",
          content: "<p>Hello SEO world</p>",
          labels: ["SEO", "AI"],
          is_draft: true,
        },
      },
    }),
  });

  const res = await handleRequest(
    req,
    { GOOGLE_ACCESS_TOKEN: "mock-token" },
    mockFetch
  );
  const json = await res.json();
  assert.equal(json.result.isError, false);
  assert.equal(capturedMethod, "POST");
  assert.ok(
    capturedUrl.startsWith(
      "https://www.googleapis.com/blogger/v3/blogs/123456/posts?isDraft=true"
    )
  );
});

test("blogger_upload_image uploads base64 image to R2 binding and returns HTML snippet", async () => {
  let storedKey = "";
  const mockBucket = {
    async put(key, bytes) {
      storedKey = key;
      assert.ok(bytes.byteLength > 0);
    },
  };

  const req = new Request("https://blogger-mcp.workers.dev/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "blogger_upload_image",
        arguments: {
          filename: "banner.png",
          image_base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          content_type: "image/png",
          alt_text: "Sample banner",
        },
      },
    }),
  });

  const res = await handleRequest(req, {
    IMAGES_BUCKET: mockBucket,
    R2_PUBLIC_BASE_URL: "https://media.example.com",
  });
  const json = await res.json();
  assert.equal(json.result.isError, false);
  const payload = JSON.parse(json.result.content[0].text);
  assert.equal(payload.key, storedKey);
  assert.ok(payload.url.startsWith("https://media.example.com/blogger-images/"));
  assert.ok(payload.html_snippet.includes('alt="Sample banner"'));
});
