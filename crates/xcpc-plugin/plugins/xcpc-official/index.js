const FEED_BASE_URL = "https://lihaoze123.github.io/xcpc-workstation/feed";

const FEED_ENDPOINTS = {
  announcements: FEED_BASE_URL + "/announcements.json",
  releases: FEED_BASE_URL + "/releases.json",
};

function fetchFeedDocument(url) {
  const res = host.http.fetch({
    url,
    method: "GET",
    headers: {
      Accept: "application/json",
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error("Official feed HTTP " + res.status + " for " + url);
  }
  const data = JSON.parse(res.body);
  if (!data || !Array.isArray(data.items)) {
    throw new Error("Official feed payload missing items array for " + url);
  }
  return data.items;
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim();
  const title = String(raw.title || "").trim();
  const url = String(raw.url || "").trim();
  if (!id || !title || !url) return null;

  const item = { id, title, url };

  if (typeof raw.author === "string" && raw.author.trim()) {
    item.author = raw.author.trim();
  }
  if (typeof raw.published_at === "number" && Number.isFinite(raw.published_at)) {
    item.published_at = Math.trunc(raw.published_at);
  }
  if (typeof raw.summary === "string" && raw.summary.trim()) {
    item.summary = raw.summary.trim();
  }
  if (typeof raw.content === "string" && raw.content.trim()) {
    item.content = raw.content;
    item.content_format =
      typeof raw.content_format === "string" && raw.content_format.trim()
        ? raw.content_format.trim()
        : "markdown";
  }
  if (Array.isArray(raw.tags)) {
    const tags = raw.tags
      .map((tag) => String(tag || "").trim())
      .filter((tag) => tag.length > 0);
    if (tags.length > 0) {
      item.tags = tags;
    }
  }
  return item;
}

function fetchInfoFeed(ctx) {
  const feedId = String((ctx && ctx.feedId) || "").trim();
  const endpoint = FEED_ENDPOINTS[feedId];
  if (!endpoint) {
    throw new Error("Unknown official feedId: " + feedId);
  }

  const since =
    ctx && typeof ctx.since === "number" && Number.isFinite(ctx.since)
      ? Math.trunc(ctx.since)
      : null;

  const rawItems = fetchFeedDocument(endpoint);
  const items = [];
  for (const raw of rawItems) {
    const item = normalizeItem(raw);
    if (!item) continue;
    if (since !== null && item.published_at != null && item.published_at < since) {
      continue;
    }
    items.push(item);
  }

  return { items };
}

module.exports = {
  fetchInfoFeed,
};
