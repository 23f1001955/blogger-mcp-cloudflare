/**
 * Blogger SEO/GEO/AEO Custom MCP Server for Cloudflare Workers
 * Protocol: MCP Streamable HTTP (JSON-RPC 2.0) on /mcp
 * Zero external dependencies — runs natively on Cloudflare Workers.
 */

const SERVER_INFO = {
  name: "blogger-seo-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2025-03-26";
const BLOGGER_API_BASE = "https://www.googleapis.com/blogger/v3";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

// In-memory isolate cache for Google OAuth access token
let cachedToken = {
  accessToken: null,
  expiresAt: 0,
};

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-API-Key, Mcp-Session-Id, Accept",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    ...extra,
  };
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    }),
  });
}

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: "2.0", id: id ?? null, error: err };
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeFileName(name = "image.webp") {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "image.webp";
}

function checkAuth(request, env) {
  const expectedKey = env.MCP_API_KEY;
  if (!expectedKey) return true; // Open if MCP_API_KEY secret is not configured
  const authHeader = request.headers.get("Authorization") || "";
  const apiKeyHeader = request.headers.get("X-API-Key") || "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  return bearerToken === expectedKey || apiKeyHeader === expectedKey;
}

async function getGoogleAccessToken(env, fetchImpl = fetch) {
  if (env.GOOGLE_ACCESS_TOKEN) {
    return env.GOOGLE_ACCESS_TOKEN;
  }

  const now = Date.now();
  if (cachedToken.accessToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.accessToken;
  }

  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  const refreshToken = env.GOOGLE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Missing Google OAuth credentials. Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REFRESH_TOKEN as Cloudflare Worker secrets."
    );
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const resp = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(
      `Failed to refresh Google OAuth token (${resp.status}): ${JSON.stringify(data)}`
    );
  }

  const expiresInMs = (Number(data.expires_in) || 3500) * 1000;
  cachedToken = {
    accessToken: data.access_token,
    expiresAt: now + expiresInMs,
  };
  return cachedToken.accessToken;
}

async function bloggerFetch(env, path, options = {}, fetchImpl = fetch) {
  const token = await getGoogleAccessToken(env, fetchImpl);
  const url = `${BLOGGER_API_BASE}${path}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {}),
  };

  const resp = await fetchImpl(url, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (resp.status === 204) {
    return { deleted: true };
  }

  const text = await resp.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }

  if (!resp.ok) {
    throw new Error(
      `Blogger API error (${resp.status}) on ${options.method || "GET"} ${path}: ${JSON.stringify(parsed)}`
    );
  }
  return parsed;
}

function buildSeoGeoAeoHtml(args) {
  const {
    title,
    direct_answer,
    author_name = "Editorial Team",
    publisher_name = "",
    date_published = new Date().toISOString(),
    featured_image,
    sections = [],
    comparison_table,
    faqs = [],
    citations = [],
    include_json_ld = true,
  } = args;

  const parts = [];

  if (featured_image && featured_image.url) {
    const alt = escapeHtml(featured_image.alt || title);
    const caption = featured_image.caption
      ? `<figcaption style="font-size:0.9em;color:#555;margin-top:6px;">${escapeHtml(featured_image.caption)}</figcaption>`
      : "";
    parts.push(
      `<figure style="margin:0 0 20px 0;">` +
        `<img src="${escapeHtml(featured_image.url)}" alt="${alt}" title="${alt}" loading="eager" style="max-width:100%;height:auto;border-radius:8px;" />` +
        `${caption}</figure>`
    );
  }

  if (direct_answer) {
    parts.push(
      `<section class="aeo-summary" style="background:#f8fafc;border-left:4px solid #2563eb;padding:14px 18px;margin:16px 0 24px 0;border-radius:6px;">` +
        `<p style="margin:0;"><strong>Quick Answer:</strong> ${escapeHtml(direct_answer)}</p>` +
        `</section>`
    );
  }

  for (const sec of sections) {
    if (sec.heading) {
      parts.push(`<h2>${escapeHtml(sec.heading)}</h2>`);
    }
    if (sec.answer_first) {
      parts.push(`<p><strong>${escapeHtml(sec.answer_first)}</strong></p>`);
    }
    if (sec.body_html) {
      parts.push(sec.body_html);
    } else if (sec.body_text) {
      const paras = String(sec.body_text)
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const p of paras) {
        parts.push(`<p>${escapeHtml(p)}</p>`);
      }
    }
    if (Array.isArray(sec.bullets) && sec.bullets.length > 0) {
      parts.push(
        `<ul>${sec.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>`
      );
    }
    if (sec.image && sec.image.url) {
      const alt = escapeHtml(sec.image.alt || sec.heading || title);
      const caption = sec.image.caption
        ? `<figcaption style="font-size:0.9em;color:#555;margin-top:6px;">${escapeHtml(sec.image.caption)}</figcaption>`
        : "";
      parts.push(
        `<figure style="margin:18px 0;">` +
          `<img src="${escapeHtml(sec.image.url)}" alt="${alt}" title="${alt}" loading="lazy" style="max-width:100%;height:auto;border-radius:8px;" />` +
          `${caption}</figure>`
      );
    }
  }

  if (
    comparison_table &&
    Array.isArray(comparison_table.headers) &&
    Array.isArray(comparison_table.rows)
  ) {
    const caption = comparison_table.title
      ? `<h2>${escapeHtml(comparison_table.title)}</h2>`
      : "";
    const ths = comparison_table.headers
      .map(
        (h) =>
          `<th style="border:1px solid #e2e8f0;padding:10px;background:#f1f5f9;text-align:left;">${escapeHtml(h)}</th>`
      )
      .join("");
    const trs = comparison_table.rows
      .map(
        (row) =>
          `<tr>${row
            .map(
              (cell) =>
                `<td style="border:1px solid #e2e8f0;padding:10px;">${escapeHtml(cell)}</td>`
            )
            .join("")}</tr>`
      )
      .join("");
    parts.push(
      `${caption}<div style="overflow-x:auto;margin:20px 0;">` +
        `<table style="width:100%;border-collapse:collapse;"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>` +
        `</div>`
    );
  }

  if (Array.isArray(faqs) && faqs.length > 0) {
    parts.push(`<h2>Frequently Asked Questions</h2>`);
    for (const faq of faqs) {
      parts.push(`<h3>${escapeHtml(faq.question)}</h3>`);
      parts.push(`<p>${escapeHtml(faq.answer)}</p>`);
    }
  }

  if (Array.isArray(citations) && citations.length > 0) {
    const items = citations
      .map((c) => {
        const label = escapeHtml(c.title || c.url);
        return `<li><a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${label}</a></li>`;
      })
      .join("");
    parts.push(`<h2>References & Sources</h2><ul>${items}</ul>`);
  }

  if (include_json_ld) {
    const graph = [];
    const articleSchema = {
      "@type": "BlogPosting",
      headline: title,
      description: direct_answer || title,
      datePublished: date_published,
      dateModified: date_published,
      author: {
        "@type": "Person",
        name: author_name,
      },
    };
    if (publisher_name) {
      articleSchema.publisher = {
        "@type": "Organization",
        name: publisher_name,
      };
    }
    if (featured_image && featured_image.url) {
      articleSchema.image = [featured_image.url];
    }
    graph.push(articleSchema);

    if (Array.isArray(faqs) && faqs.length > 0) {
      graph.push({
        "@type": "FAQPage",
        mainEntity: faqs.map((f) => ({
          "@type": "Question",
          name: f.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: f.answer,
          },
        })),
      });
    }

    const jsonLd = {
      "@context": "https://schema.org",
      "@graph": graph,
    };
    parts.push(
      `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`
    );
  }

  return parts.join("\n\n");
}

function decodeBase64ToBytes(base64Str) {
  const clean = base64Str.replace(/^data:[^;]+;base64,/, "").trim();
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const TOOLS = [
  {
    name: "blogger_list_blogs",
    description:
      "List all Google Blogger blogs owned or accessible by the authenticated user, returning blog IDs, names, URLs, and post counts.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["LIVE", "DELETED"],
          description: "Optional blog status filter (default LIVE).",
        },
      },
    },
  },
  {
    name: "blogger_get_blog_by_url",
    description:
      "Look up a Blogger blog and its blogId from its public URL (e.g. https://myblog.blogspot.com).",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string", description: "Full public URL of the blog." },
      },
    },
  },
  {
    name: "blogger_list_posts",
    description:
      "List posts in a Blogger blog with optional filtering by status (live, draft, scheduled), labels, and pagination.",
    inputSchema: {
      type: "object",
      required: ["blog_id"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        status: {
          type: "string",
          enum: ["live", "draft", "scheduled"],
          description: "Filter by post status.",
        },
        labels: {
          type: "string",
          description: "Comma-separated labels to filter by.",
        },
        max_results: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description: "Max number of posts to return (default 20).",
        },
        page_token: {
          type: "string",
          description: "Continuation token from a previous response.",
        },
        fetch_bodies: {
          type: "boolean",
          description: "Whether to include full HTML bodies (default false).",
        },
      },
    },
  },
  {
    name: "blogger_get_post",
    description:
      "Fetch a single Blogger post by post_id (or by relative path like /2026/12/my-post.html).",
    inputSchema: {
      type: "object",
      required: ["blog_id"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        post_id: {
          type: "string",
          description: "Post ID (provide either post_id or path).",
        },
        path: {
          type: "string",
          description:
            "Relative post path such as /2026/12/my-post.html (if post_id is not known).",
        },
      },
    },
  },
  {
    name: "blogger_search_posts",
    description:
      "Search posts in a Blogger blog by keyword query (useful for finding internal link targets and avoiding duplicate topics).",
    inputSchema: {
      type: "object",
      required: ["blog_id", "query"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        query: { type: "string", description: "Search query string." },
        fetch_bodies: {
          type: "boolean",
          description: "Include post HTML bodies (default false).",
        },
      },
    },
  },
  {
    name: "blogger_create_post",
    description:
      "Create a new Blogger post as a draft or live post with HTML content (supports embedded images and JSON-LD schema), labels, and optional scheduled publish date.",
    inputSchema: {
      type: "object",
      required: ["blog_id", "title", "content"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        title: { type: "string", description: "SEO-friendly post title." },
        content: {
          type: "string",
          description:
            "Full HTML body of the post (including <img> tags and optional JSON-LD schema).",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Array of Blogger labels/tags.",
        },
        is_draft: {
          type: "boolean",
          description:
            "If true, saves as draft instead of publishing immediately (default true for safety).",
        },
        published: {
          type: "string",
          description:
            "Optional RFC 3339 / ISO-8601 publish timestamp (e.g. 2026-12-20T10:00:00+05:30).",
        },
        fetch_images: {
          type: "boolean",
          description: "Return image metadata extracted by Blogger.",
        },
      },
    },
  },
  {
    name: "blogger_patch_post",
    description:
      "Partially update an existing Blogger post's title, HTML content, labels, or publish timestamp without overwriting unspecified fields.",
    inputSchema: {
      type: "object",
      required: ["blog_id", "post_id"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        post_id: { type: "string", description: "Blogger post ID." },
        title: { type: "string", description: "Updated title." },
        content: { type: "string", description: "Updated HTML content." },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Updated labels list.",
        },
        published: {
          type: "string",
          description: "Updated RFC 3339 publish timestamp.",
        },
      },
    },
  },
  {
    name: "blogger_publish_post",
    description:
      "Publish an existing draft post immediately or schedule it for a future publish_date.",
    inputSchema: {
      type: "object",
      required: ["blog_id", "post_id"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        post_id: { type: "string", description: "Draft post ID to publish." },
        publish_date: {
          type: "string",
          description:
            "Optional RFC 3339 timestamp to schedule publication.",
        },
      },
    },
  },
  {
    name: "blogger_revert_post",
    description: "Revert a published or scheduled Blogger post back to draft status.",
    inputSchema: {
      type: "object",
      required: ["blog_id", "post_id"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        post_id: { type: "string", description: "Post ID to revert to draft." },
      },
    },
  },
  {
    name: "blogger_delete_post",
    description:
      "Permanently delete a Blogger post. Requires confirm=true as a safety guard.",
    inputSchema: {
      type: "object",
      required: ["blog_id", "post_id", "confirm"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        post_id: { type: "string", description: "Post ID to delete." },
        confirm: {
          type: "boolean",
          description: "Must be true to execute deletion.",
        },
      },
    },
  },
  {
    name: "blogger_list_pages",
    description: "List static pages (e.g. About, Contact, Privacy Policy) on a Blogger blog.",
    inputSchema: {
      type: "object",
      required: ["blog_id"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        status: {
          type: "string",
          enum: ["live", "draft"],
          description: "Optional page status filter.",
        },
      },
    },
  },
  {
    name: "blogger_create_page",
    description: "Create a static Blogger page (About, Contact, Pillar page, etc.).",
    inputSchema: {
      type: "object",
      required: ["blog_id", "title", "content"],
      properties: {
        blog_id: { type: "string", description: "Blogger blog ID." },
        title: { type: "string", description: "Page title." },
        content: { type: "string", description: "HTML content of the page." },
        is_draft: {
          type: "boolean",
          description: "Save as draft (default true).",
        },
      },
    },
  },
  {
    name: "blogger_upload_image",
    description:
      "Upload an image (from base64 data or a source URL) to the bound Cloudflare R2 bucket and return its public HTTPS URL plus an SEO-ready HTML <figure> snippet.",
    inputSchema: {
      type: "object",
      required: ["filename"],
      properties: {
        filename: {
          type: "string",
          description: "Target filename, e.g. hero-blogger-seo.webp",
        },
        image_base64: {
          type: "string",
          description:
            "Base64-encoded image bytes (provide either image_base64 or source_url).",
        },
        source_url: {
          type: "string",
          description:
            "Public URL of an image to fetch and mirror into R2 (if image_base64 is not provided).",
        },
        content_type: {
          type: "string",
          description: "MIME type such as image/webp, image/png, image/jpeg.",
        },
        alt_text: {
          type: "string",
          description: "SEO alt text for the returned HTML snippet.",
        },
        caption: {
          type: "string",
          description: "Optional caption for the returned <figure> snippet.",
        },
        folder: {
          type: "string",
          description: "Optional key prefix/folder (default: blogger-images).",
        },
      },
    },
  },
  {
    name: "blogger_build_seo_post_html",
    description:
      "Build clean, Blogger-ready SEO + GEO + AEO optimized HTML with an answer-first summary box, semantic H2/H3 sections, lazy-loaded figures, comparison table, FAQ section, citations, and embedded BlogPosting + FAQPage JSON-LD schema.",
    inputSchema: {
      type: "object",
      required: ["title", "direct_answer"],
      properties: {
        title: { type: "string", description: "Post headline." },
        direct_answer: {
          type: "string",
          description:
            "40-60 word direct answer for AEO / featured snippets and schema description.",
        },
        author_name: { type: "string", description: "Author name for BlogPosting schema." },
        publisher_name: {
          type: "string",
          description: "Blog/brand name for BlogPosting schema.",
        },
        date_published: {
          type: "string",
          description: "ISO-8601 publish date.",
        },
        featured_image: {
          type: "object",
          properties: {
            url: { type: "string" },
            alt: { type: "string" },
            caption: { type: "string" },
          },
        },
        sections: {
          type: "array",
          items: {
            type: "object",
            properties: {
              heading: { type: "string" },
              answer_first: { type: "string" },
              body_text: { type: "string" },
              body_html: { type: "string" },
              bullets: { type: "array", items: { type: "string" } },
              image: {
                type: "object",
                properties: {
                  url: { type: "string" },
                  alt: { type: "string" },
                  caption: { type: "string" },
                },
              },
            },
          },
        },
        comparison_table: {
          type: "object",
          properties: {
            title: { type: "string" },
            headers: { type: "array", items: { type: "string" } },
            rows: {
              type: "array",
              items: { type: "array", items: { type: "string" } },
            },
          },
        },
        faqs: {
          type: "array",
          items: {
            type: "object",
            required: ["question", "answer"],
            properties: {
              question: { type: "string" },
              answer: { type: "string" },
            },
          },
        },
        citations: {
          type: "array",
          items: {
            type: "object",
            required: ["url"],
            properties: {
              title: { type: "string" },
              url: { type: "string" },
            },
          },
        },
        include_json_ld: {
          type: "boolean",
          description: "Embed BlogPosting + FAQPage JSON-LD schema (default true).",
        },
      },
    },
  },
];

async function executeTool(name, args = {}, env = {}, fetchImpl = fetch) {
  switch (name) {
    case "blogger_list_blogs": {
      const qs = new URLSearchParams();
      if (args.status) qs.set("status", args.status);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return await bloggerFetch(env, `/users/self/blogs${suffix}`, {}, fetchImpl);
    }

    case "blogger_get_blog_by_url": {
      const qs = new URLSearchParams({ url: args.url });
      return await bloggerFetch(env, `/blogs/byurl?${qs.toString()}`, {}, fetchImpl);
    }

    case "blogger_list_posts": {
      const qs = new URLSearchParams();
      if (args.status) qs.set("status", args.status);
      if (args.labels) qs.set("labels", args.labels);
      qs.set("maxResults", String(args.max_results || 20));
      qs.set("fetchBodies", String(Boolean(args.fetch_bodies)));
      if (args.page_token) qs.set("pageToken", args.page_token);
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/posts?${qs.toString()}`,
        {},
        fetchImpl
      );
    }

    case "blogger_get_post": {
      if (args.post_id) {
        return await bloggerFetch(
          env,
          `/blogs/${encodeURIComponent(args.blog_id)}/posts/${encodeURIComponent(args.post_id)}`,
          {},
          fetchImpl
        );
      }
      if (args.path) {
        const qs = new URLSearchParams({ path: args.path });
        return await bloggerFetch(
          env,
          `/blogs/${encodeURIComponent(args.blog_id)}/posts/bypath?${qs.toString()}`,
          {},
          fetchImpl
        );
      }
      throw new Error("Provide either post_id or path.");
    }

    case "blogger_search_posts": {
      const qs = new URLSearchParams({
        q: args.query,
        fetchBodies: String(Boolean(args.fetch_bodies)),
      });
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/posts/search?${qs.toString()}`,
        {},
        fetchImpl
      );
    }

    case "blogger_create_post": {
      const isDraft = args.is_draft !== undefined ? Boolean(args.is_draft) : true;
      const qs = new URLSearchParams({
        isDraft: String(isDraft),
        fetchBody: "true",
      });
      if (args.fetch_images) qs.set("fetchImages", "true");
      const payload = {
        kind: "blogger#post",
        title: args.title,
        content: args.content,
      };
      if (Array.isArray(args.labels)) payload.labels = args.labels;
      if (args.published) payload.published = args.published;

      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/posts?${qs.toString()}`,
        { method: "POST", body: payload },
        fetchImpl
      );
    }

    case "blogger_patch_post": {
      const payload = {};
      if (args.title !== undefined) payload.title = args.title;
      if (args.content !== undefined) payload.content = args.content;
      if (args.labels !== undefined) payload.labels = args.labels;
      if (args.published !== undefined) payload.published = args.published;
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/posts/${encodeURIComponent(args.post_id)}`,
        { method: "PATCH", body: payload },
        fetchImpl
      );
    }

    case "blogger_publish_post": {
      const qs = new URLSearchParams();
      if (args.publish_date) qs.set("publishDate", args.publish_date);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/posts/${encodeURIComponent(args.post_id)}/publish${suffix}`,
        { method: "POST" },
        fetchImpl
      );
    }

    case "blogger_revert_post": {
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/posts/${encodeURIComponent(args.post_id)}/revert`,
        { method: "POST" },
        fetchImpl
      );
    }

    case "blogger_delete_post": {
      if (args.confirm !== true) {
        throw new Error("Deletion aborted: pass confirm=true to delete a post.");
      }
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/posts/${encodeURIComponent(args.post_id)}`,
        { method: "DELETE" },
        fetchImpl
      );
    }

    case "blogger_list_pages": {
      const qs = new URLSearchParams();
      if (args.status) qs.set("status", args.status);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/pages${suffix}`,
        {},
        fetchImpl
      );
    }

    case "blogger_create_page": {
      const isDraft = args.is_draft !== undefined ? Boolean(args.is_draft) : true;
      const qs = new URLSearchParams({ isDraft: String(isDraft) });
      return await bloggerFetch(
        env,
        `/blogs/${encodeURIComponent(args.blog_id)}/pages?${qs.toString()}`,
        {
          method: "POST",
          body: {
            kind: "blogger#page",
            title: args.title,
            content: args.content,
          },
        },
        fetchImpl
      );
    }

    case "blogger_upload_image": {
      if (!env.IMAGES_BUCKET) {
        throw new Error(
          "R2 bucket binding IMAGES_BUCKET is not configured in wrangler.toml. Bind an R2 bucket and set R2_PUBLIC_BASE_URL to enable direct image uploads."
        );
      }
      const baseUrl = (env.R2_PUBLIC_BASE_URL || "").replace(/\/+$/, "");
      if (!baseUrl) {
        throw new Error(
          "R2_PUBLIC_BASE_URL is not configured. Set your R2 custom domain or r2.dev public URL."
        );
      }

      let bytes;
      let contentType = args.content_type || "image/webp";

      if (args.image_base64) {
        bytes = decodeBase64ToBytes(args.image_base64);
      } else if (args.source_url) {
        const imgResp = await fetchImpl(args.source_url);
        if (!imgResp.ok) {
          throw new Error(`Failed to fetch source_url (${imgResp.status}).`);
        }
        contentType =
          args.content_type ||
          imgResp.headers.get("content-type") ||
          "image/webp";
        bytes = new Uint8Array(await imgResp.arrayBuffer());
      } else {
        throw new Error("Provide either image_base64 or source_url.");
      }

      const folder = sanitizeFileName(args.folder || "blogger-images");
      const safeName = sanitizeFileName(args.filename);
      const key = `${folder}/${Date.now()}-${safeName}`;

      await env.IMAGES_BUCKET.put(key, bytes, {
        httpMetadata: {
          contentType,
          cacheControl: "public, max-age=31536000, immutable",
        },
      });

      const publicUrl = `${baseUrl}/${key}`;
      const alt = escapeHtml(args.alt_text || safeName);
      const captionHtml = args.caption
        ? `<figcaption>${escapeHtml(args.caption)}</figcaption>`
        : "";
      const htmlSnippet = `<figure><img src="${escapeHtml(publicUrl)}" alt="${alt}" title="${alt}" loading="lazy" style="max-width:100%;height:auto;border-radius:8px;" />${captionHtml}</figure>`;

      return {
        key,
        url: publicUrl,
        content_type: contentType,
        size_bytes: bytes.byteLength,
        html_snippet: htmlSnippet,
      };
    }

    case "blogger_build_seo_post_html": {
      const html = buildSeoGeoAeoHtml(args);
      return {
        title: args.title,
        html,
        char_count: html.length,
        has_json_ld: args.include_json_ld !== false,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleJsonRpcMessage(msg, env, fetchImpl = fetch) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    return jsonRpcError(null, -32600, "Invalid JSON-RPC 2.0 request");
  }

  const { id, method, params } = msg;

  // Notifications have no id and expect no response body
  if (id === undefined) {
    return null;
  }

  try {
    switch (method) {
      case "initialize":
        return jsonRpcResult(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        });

      case "ping":
        return jsonRpcResult(id, {});

      case "tools/list":
        return jsonRpcResult(id, { tools: TOOLS });

      case "tools/call": {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        if (!toolName) {
          return jsonRpcError(id, -32602, "Missing required param: name");
        }
        try {
          const data = await executeTool(toolName, toolArgs, env, fetchImpl);
          return jsonRpcResult(id, {
            content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
            isError: false,
          });
        } catch (toolErr) {
          return jsonRpcResult(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  { error: toolErr?.message || String(toolErr) },
                  null,
                  2
                ),
              },
            ],
            isError: true,
          });
        }
      }

      default:
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    return jsonRpcError(id, -32603, err?.message || "Internal server error");
  }
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  const url = new URL(request.url);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (url.pathname === "/" || url.pathname === "/health") {
    return jsonResponse({
      status: "ok",
      server: SERVER_INFO,
      protocol: PROTOCOL_VERSION,
      mcp_endpoint: `${url.origin}/mcp`,
      tools_count: TOOLS.length,
      oauth_configured: Boolean(
        env.GOOGLE_CLIENT_ID &&
          env.GOOGLE_CLIENT_SECRET &&
          env.GOOGLE_REFRESH_TOKEN
      ),
      r2_configured: Boolean(env.IMAGES_BUCKET && env.R2_PUBLIC_BASE_URL),
    });
  }

  if (url.pathname === "/mcp") {
    if (!checkAuth(request, env)) {
      return jsonResponse(
        jsonRpcError(null, -32001, "Unauthorized: invalid or missing API key"),
        401
      );
    }

    if (request.method === "GET") {
      return jsonResponse({
        server: SERVER_INFO,
        protocol: PROTOCOL_VERSION,
        transport: "streamable-http",
        hint: "Send JSON-RPC 2.0 POST requests to /mcp",
      });
    }

    if (request.method === "DELETE") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (request.method !== "POST") {
      return jsonResponse(
        jsonRpcError(null, -32600, "Method not allowed. Use POST /mcp."),
        405
      );
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse(jsonRpcError(null, -32700, "Parse error: invalid JSON"), 400);
    }

    const sessionId =
      request.headers.get("Mcp-Session-Id") ||
      (globalThis.crypto?.randomUUID
        ? globalThis.crypto.randomUUID()
        : `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

    if (Array.isArray(payload)) {
      const responses = [];
      for (const item of payload) {
        const res = await handleJsonRpcMessage(item, env, fetchImpl);
        if (res !== null) responses.push(res);
      }
      if (responses.length === 0) {
        return new Response(null, {
          status: 202,
          headers: corsHeaders({ "Mcp-Session-Id": sessionId }),
        });
      }
      return jsonResponse(responses, 200, { "Mcp-Session-Id": sessionId });
    }

    const result = await handleJsonRpcMessage(payload, env, fetchImpl);
    if (result === null) {
      return new Response(null, {
        status: 202,
        headers: corsHeaders({ "Mcp-Session-Id": sessionId }),
      });
    }
    return jsonResponse(result, 200, { "Mcp-Session-Id": sessionId });
  }

  return jsonResponse({ error: "Not found", mcp_endpoint: "/mcp" }, 404);
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  },
};

export { TOOLS, buildSeoGeoAeoHtml, executeTool };
