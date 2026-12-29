export type VideoEmbedProvider = "youtube" | "bilibili" | "vimeo" | "direct";

export type VideoEmbedInfo =
  | {
      provider: "youtube" | "bilibili" | "vimeo";
      label: string;
      embedUrl: string;
      originalUrl: string;
      id: string;
      isPortrait?: boolean;
    }
  | {
      provider: "direct";
      label: string;
      src: string;
      originalUrl: string;
    };

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const BILIBILI_HOSTS = new Set([
  "bilibili.com",
  "www.bilibili.com",
  "m.bilibili.com",
]);

const VIMEO_HOSTS = new Set([
  "vimeo.com",
  "www.vimeo.com",
  "player.vimeo.com",
]);

const DIRECT_VIDEO_EXTS = new Set(["mp4", "m4v", "webm", "mov", "ogv"]);
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const BILIBILI_BV_RE = /^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/;
const BILIBILI_AV_RE = /^\/video\/av(\d{1,15})(?:\/|$)/i;
const VIMEO_ID_RE = /^\/(?:video\/)?(\d{4,12})(?:\/|$)/;

/** Parses `90`, `90s`, `2m30s`, or `1h2m3s` into non-negative whole seconds. */
export function parseStartSeconds(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(secs) && secs > 0 ? secs : undefined;
  }
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(trimmed);
  if (!match) return undefined;
  const hours = match[1] ? Number.parseInt(match[1], 10) : 0;
  const mins = match[2] ? Number.parseInt(match[2], 10) : 0;
  const secs = match[3] ? Number.parseInt(match[3], 10) : 0;
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

function getDirectVideoExt(pathname: string): string | null {
  const clean = pathname.toLowerCase();
  const slash = clean.lastIndexOf("/");
  const name = slash >= 0 ? clean.slice(slash + 1) : clean;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return null;
  const ext = name.slice(dot + 1);
  return DIRECT_VIDEO_EXTS.has(ext) ? ext : null;
}

function parseYouTube(parsed: URL): VideoEmbedInfo | null {
  const host = parsed.hostname.toLowerCase();
  let id: string | null = null;
  let isPortrait = false;

  if (host === "youtu.be") {
    const seg = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    id = seg || null;
  } else if (parsed.pathname === "/watch") {
    id = parsed.searchParams.get("v");
  } else {
    const shortsMatch = /^\/shorts\/([^/?#]+)/.exec(parsed.pathname);
    const embedMatch = /^\/embed\/([^/?#]+)/.exec(parsed.pathname);
    const liveMatch = /^\/live\/([^/?#]+)/.exec(parsed.pathname);
    if (shortsMatch) {
      id = shortsMatch[1];
      isPortrait = true;
    } else if (embedMatch) {
      id = embedMatch[1];
    } else if (liveMatch) {
      id = liveMatch[1];
    }
  }

  if (!id || !YOUTUBE_ID_RE.test(id)) return null;
  const start = parseStartSeconds(parsed.searchParams.get("start") ?? parsed.searchParams.get("t"));
  const params = new URLSearchParams({ rel: "0" });
  if (start !== undefined) params.set("start", String(start));
  return {
    provider: "youtube",
    label: "YouTube",
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}?${params.toString()}`,
    originalUrl: parsed.toString(),
    id,
    ...(isPortrait ? { isPortrait: true } : {}),
  };
}

function parseBilibili(parsed: URL): VideoEmbedInfo | null {
  const bvMatch = BILIBILI_BV_RE.exec(parsed.pathname);
  const avMatch = bvMatch ? null : BILIBILI_AV_RE.exec(parsed.pathname);
  if (!bvMatch && !avMatch) return null;

  const pageRaw = parsed.searchParams.get("p");
  const pageNum = pageRaw && /^\d+$/.test(pageRaw) ? Math.max(1, Number.parseInt(pageRaw, 10)) : 1;
  const start = parseStartSeconds(parsed.searchParams.get("t"));

  const params = new URLSearchParams();
  let id: string;
  if (bvMatch) {
    id = bvMatch[1];
    params.set("bvid", id);
  } else {
    id = `av${avMatch![1]}`;
    params.set("aid", avMatch![1]);
  }
  params.set("page", String(pageNum));
  params.set("high_quality", "1");
  params.set("danmaku", "0");
  params.set("autoplay", "0");
  if (start !== undefined) params.set("t", String(start));

  return {
    provider: "bilibili",
    label: "哔哩哔哩",
    embedUrl: `https://player.bilibili.com/player.html?${params.toString()}`,
    originalUrl: parsed.toString(),
    id,
  };
}

function parseVimeo(parsed: URL): VideoEmbedInfo | null {
  const match = VIMEO_ID_RE.exec(parsed.pathname);
  if (!match) return null;
  const id = match[1];
  return {
    provider: "vimeo",
    label: "Vimeo",
    embedUrl: `https://player.vimeo.com/video/${id}?dnt=1`,
    originalUrl: parsed.toString(),
    id,
  };
}

export function parseVideoEmbed(rawUrl: string): VideoEmbedInfo | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host)) return parseYouTube(parsed);
  if (BILIBILI_HOSTS.has(host)) return parseBilibili(parsed);
  if (VIMEO_HOSTS.has(host)) return parseVimeo(parsed);

  if (getDirectVideoExt(parsed.pathname) !== null) {
    return {
      provider: "direct",
      label: "网络视频",
      src: parsed.toString(),
      originalUrl: parsed.toString(),
    };
  }

  return null;
}
