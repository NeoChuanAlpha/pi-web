import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseStartSeconds, parseVideoEmbed } from "./video-embeds.ts";

describe("video-embeds", () => {
  it("parses start time query values cleanly", () => {
    assert.equal(parseStartSeconds("90"), 90);
    assert.equal(parseStartSeconds("90s"), 90);
    assert.equal(parseStartSeconds("2m30s"), 150);
    assert.equal(parseStartSeconds("1h2m3s"), 3723);
    assert.equal(parseStartSeconds("0"), undefined);
    assert.equal(parseStartSeconds("invalid"), undefined);
  });

  it("parses YouTube watch, youtu.be, shorts, and embed URLs", () => {
    const watch = parseVideoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=45s");
    assert.ok(watch && watch.provider === "youtube");
    assert.equal(watch.embedUrl, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&start=45");

    const short = parseVideoEmbed("https://youtu.be/dQw4w9WgXcQ?t=1m10s");
    assert.ok(short && short.provider === "youtube");
    assert.equal(short.embedUrl, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&start=70");

    const shorts = parseVideoEmbed("https://www.youtube.com/shorts/dQw4w9WgXcQ");
    assert.ok(shorts && shorts.provider === "youtube");
    assert.equal(shorts.isPortrait, true);
  });

  it("parses Bilibili BV and av URLs with page and autoplay disabled", () => {
    const bv = parseVideoEmbed("https://www.bilibili.com/video/BV1GJ411x7h7?p=2&t=30");
    assert.ok(bv && bv.provider === "bilibili");
    assert.equal(bv.label, "哔哩哔哩");
    assert.equal(
      bv.embedUrl,
      "https://player.bilibili.com/player.html?bvid=BV1GJ411x7h7&page=2&high_quality=1&danmaku=0&autoplay=0&t=30",
    );

    const av = parseVideoEmbed("https://www.bilibili.com/video/av170001/");
    assert.ok(av && av.provider === "bilibili");
    assert.equal(
      av.embedUrl,
      "https://player.bilibili.com/player.html?aid=170001&page=1&high_quality=1&danmaku=0&autoplay=0",
    );
  });

  it("parses Vimeo and direct video URLs", () => {
    const vimeo = parseVideoEmbed("https://vimeo.com/76979871");
    assert.ok(vimeo && vimeo.provider === "vimeo");
    assert.equal(vimeo.embedUrl, "https://player.vimeo.com/video/76979871?dnt=1");

    const mp4 = parseVideoEmbed("https://cdn.example.com/clips/demo.MP4?token=abc");
    assert.ok(mp4 && mp4.provider === "direct");
    assert.equal(mp4.src, "https://cdn.example.com/clips/demo.MP4?token=abc");
  });

  it("rejects unsupported schemes, lookalike domains, and invalid IDs", () => {
    assert.equal(parseVideoEmbed("javascript:alert(1)"), null);
    assert.equal(parseVideoEmbed("data:text/html,hi"), null);
    assert.equal(parseVideoEmbed("https://evil-youtube.com/watch?v=dQw4w9WgXcQ"), null);
    assert.equal(parseVideoEmbed("https://www.youtube.com/watch?v=short"), null);
    assert.equal(parseVideoEmbed("https://example.com/article"), null);
  });
});
