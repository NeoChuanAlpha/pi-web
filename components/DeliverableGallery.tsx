"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePreview } from "./ImagePreview";
import { resolveLocalFilePath, type FileLinkTarget } from "@/lib/file-links";
import { encodeFilePathForApi, getFileName } from "@/lib/file-paths";
import { parseVideoEmbed, type VideoEmbedInfo } from "@/lib/video-embeds";
import type { CustomMessage } from "@/lib/types";

export const DELIVER_CUSTOM_TYPE = "文件交付";

type DeliverKind = "image" | "audio" | "video" | "document" | "other";

interface DeliverableEntry {
  id?: string;
  name: string;
  kind?: DeliverKind;
  size?: number;
  relPath?: string;
  absPath?: string;
  caption?: string;
  staged?: boolean;
  remote?: boolean;
  url?: string;
  deliveredAt?: string;
}

const SPEED_STEPS = [1, 1.25, 1.5, 2] as const;
const WAVE_BAR_COUNT = 28;

function formatBytes(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatMessageTime(ts?: number): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (isToday) return time;
  const date = d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
  });
  return `${date} ${time}`;
}

/** Deterministic subtle waveform contour derived from the track label/URL. */
function buildWaveHeights(seed: string): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < WAVE_BAR_COUNT; i += 1) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const norm = ((h >>> 0) % 1000) / 1000;
    const envelope = 0.45 + 0.55 * Math.sin(((i + 0.5) / WAVE_BAR_COUNT) * Math.PI);
    const heightPct = Math.round((0.24 + 0.72 * norm * envelope) * 100);
    bars.push(Math.max(20, Math.min(96, heightPct)));
  }
  return bars;
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "FILE";
  return name.slice(dot + 1).toUpperCase().slice(0, 4);
}

function badgeToneClass(ext: string): string {
  const upper = ext.toUpperCase();
  if (upper === "PDF") return "is-pdf";
  if (upper === "DOC" || upper === "DOCX" || upper === "PPT" || upper === "PPTX") return "is-doc";
  if (upper === "XLS" || upper === "XLSX" || upper === "CSV") return "is-sheet";
  if (upper === "ZIP" || upper === "RAR" || upper === "7Z" || upper === "TAR" || upper === "GZ") return "is-archive";
  return "";
}

function PlayIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ marginLeft: 2 }}>
      <path d="M7 5.2v13.6a.9.9 0 0 0 1.38.76l10.9-6.8a.9.9 0 0 0 0-1.52L8.38 4.44A.9.9 0 0 0 7 5.2Z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
      <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4v11" />
      <path d="m7.5 11 4.5 4.5 4.5-4.5" />
      <path d="M5 19.5h14" />
    </svg>
  );
}

function OpenPanelIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M14.5 4.5v15" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 5h5v5" />
      <path d="M10 14 19 5" />
      <path d="M19 14v4a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18V7A1.5 1.5 0 0 1 6.5 5.5H10" />
    </svg>
  );
}

function hostOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export interface VideoEmbedCardProps {
  embed: VideoEmbedInfo;
  title?: string;
  sizeText?: string;
  downloadHref?: string;
  downloadName?: string;
  onOpenFile?: () => void;
}

/**
 * Renders direct video URLs and whitelisted platform embeds (Bilibili / YouTube / Vimeo).
 * Uses <span> containers so it is safe even when react-markdown renders inside a <p>.
 */
export function VideoEmbedCard({
  embed,
  title,
  sizeText,
  downloadHref,
  downloadName,
  onOpenFile,
}: VideoEmbedCardProps) {
  const isPlatform = embed.provider !== "direct";
  const isPortrait = isPlatform && embed.isPortrait === true;
  const fallbackTitle = isPlatform
    ? `${embed.label} · ${embed.id}`
    : getFileName(downloadName || embed.src) || "视频";
  const displayTitle = title?.trim() || fallbackTitle;
  const metaText = sizeText || (!isPlatform ? hostOf(embed.originalUrl) : "");

  return (
    <span className={isPortrait ? "dlv-video-card is-portrait" : "dlv-video-card"} data-video-provider={embed.provider}>
      {isPlatform ? (
        <span className="dlv-embed-frame">
          <iframe
            className="dlv-embed-iframe"
            src={embed.embedUrl}
            title={displayTitle}
            loading="lazy"
            referrerPolicy="no-referrer"
            allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
          />
        </span>
      ) : (
        <video
          className="dlv-video-el"
          controls
          playsInline
          preload="metadata"
          src={embed.src}
          aria-label={displayTitle}
        />
      )}
      <span className="dlv-video-foot">
        <span className="dlv-video-meta">
          {isPlatform && <span className="dlv-platform-badge">{embed.label}</span>}
          <span className="dlv-img-title" title={displayTitle}>{displayTitle}</span>
          {metaText && <span className="dlv-size">{metaText}</span>}
        </span>
        <span className="dlv-video-actions">
          {onOpenFile && (
            <button
              type="button"
              className="dlv-icon-btn"
              onClick={onOpenFile}
              aria-label="在右侧面板打开"
              title="在右侧面板打开"
            >
              <OpenPanelIcon />
            </button>
          )}
          {isPlatform && (
            <a
              href={embed.originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dlv-icon-btn"
              aria-label={`在原站打开 ${displayTitle}`}
              title="在原站打开"
            >
              <ExternalLinkIcon />
            </a>
          )}
          {!isPlatform && /^https?:\/\//i.test(embed.originalUrl) && (
            <a
              href={embed.originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dlv-icon-btn"
              aria-label={`打开原链接 ${displayTitle}`}
              title="打开原链接"
            >
              <ExternalLinkIcon />
            </a>
          )}
          {downloadHref && (
            <a
              href={downloadHref}
              download={downloadName}
              className="dlv-icon-btn"
              aria-label={`下载 ${displayTitle}`}
              title="下载视频"
            >
              <DownloadIcon />
            </a>
          )}
        </span>
      </span>
    </span>
  );
}

export interface AudioPlayerCardProps {
  src: string;
  downloadHref?: string;
  downloadName?: string;
  title?: string;
  subtitle?: string;
  onOpenFile?: () => void;
}

export function AudioPlayerCard({
  src,
  downloadHref,
  downloadName,
  title,
  subtitle,
  onOpenFile,
}: AudioPlayerCardProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIndex, setRateIndex] = useState(0);
  const [loadError, setLoadError] = useState(false);

  const label = title?.trim() || getFileName(downloadName || src) || "音频";
  const waveBars = useMemo(() => buildWaveHeights(`${label}:${src}`), [label, src]);
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const speed = SPEED_STEPS[rateIndex];

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setLoadError(false);
  }, [src]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || loadError) return;
    if (el.paused) {
      void el.play().catch(() => {
        setPlaying(false);
      });
    } else {
      el.pause();
    }
  };

  const cycleSpeed = () => {
    setRateIndex((prev) => (prev + 1) % SPEED_STEPS.length);
  };

  const handleSeek = (ratio: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(duration) || duration <= 0) return;
    const next = Math.max(0, Math.min(duration, ratio * duration));
    el.currentTime = next;
    setCurrentTime(next);
  };

  return (
    <span className="dlv-audio" role="region" aria-label={label}>
      <audio
        ref={audioRef}
        preload="metadata"
        src={src}
        aria-label={label}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setPlaying(false);
          setLoadError(true);
        }}
      />

      <button
        type="button"
        className="dlv-play-btn"
        onClick={togglePlay}
        disabled={loadError}
        aria-label={playing ? `暂停 ${label}` : `播放 ${label}`}
        title={playing ? "暂停" : "播放"}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>

      <span className="dlv-audio-main">
        <span className="dlv-audio-head">
          <span className="dlv-audio-title" title={subtitle ? `${label} — ${subtitle}` : label}>
            {label}
          </span>
          <span className="dlv-audio-time">
            {formatClock(currentTime)} / {formatClock(duration)}
          </span>
        </span>

        {loadError ? (
          <span className="dlv-audio-error">音频文件无法加载，可能已被移动或删除</span>
        ) : (
          <span className="dlv-wave-wrap">
            <input
              type="range"
              className="dlv-wave-range"
              min={0}
              max={1000}
              step={1}
              value={Math.round(progress * 1000)}
              aria-label={`${label} 播放进度`}
              onChange={(e) => handleSeek(Number(e.target.value) / 1000)}
            />
            <span className="dlv-wave-bars" aria-hidden="true">
              {waveBars.map((pct, index) => {
                const played = (index + 0.5) / waveBars.length <= progress;
                return (
                  <span
                    key={index}
                    className={played ? "dlv-wave-bar is-played" : "dlv-wave-bar"}
                    style={{ height: `${pct}%` }}
                  />
                );
              })}
            </span>
          </span>
        )}
      </span>

      <span className="dlv-audio-controls">
        <button
          type="button"
          className="dlv-speed-btn"
          onClick={cycleSpeed}
          aria-label={`切换播放倍速，当前 ${speed} 倍`}
          title="切换倍速"
        >
          {speed}×
        </button>
        {onOpenFile && (
          <button
            type="button"
            className="dlv-icon-btn"
            onClick={onOpenFile}
            aria-label="在右侧面板打开"
            title="在右侧面板打开"
          >
            <OpenPanelIcon />
          </button>
        )}
        {downloadHref && (
          <a
            href={downloadHref}
            download={downloadName}
            className="dlv-icon-btn"
            aria-label={`下载 ${label}`}
            title="下载"
          >
            <DownloadIcon />
          </a>
        )}
      </span>
    </span>
  );
}

function readDeliverableItems(message: CustomMessage): DeliverableEntry[] {
  const details = message.details;
  if (!details || typeof details !== "object") return [];
  const raw = (details as { items?: unknown }).items;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is DeliverableEntry =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as DeliverableEntry).name === "string" &&
      (item as DeliverableEntry).name.length > 0,
  );
}

export function hasDeliverableItems(message: CustomMessage): boolean {
  return readDeliverableItems(message).length > 0;
}

function resolveItemPaths(item: DeliverableEntry, cwd?: string): {
  resolved: string | null;
  readUrl: string;
  downloadUrl: string;
  isRemote: boolean;
} {
  if (item.remote && item.url && /^https?:\/\//i.test(item.url)) {
    return {
      resolved: null,
      readUrl: item.url,
      downloadUrl: item.url,
      isRemote: true,
    };
  }
  const candidate = item.relPath || item.absPath || "";
  const resolved = resolveLocalFilePath(candidate, cwd);
  const target = resolved || item.absPath || candidate;
  const encoded = target ? encodeFilePathForApi(target) : "";
  return {
    resolved: target || null,
    readUrl: encoded ? `/api/files/${encoded}?type=read` : "",
    downloadUrl: encoded ? `/api/files/${encoded}?type=download` : "",
    isRemote: false,
  };
}

function detectKind(item: DeliverableEntry): DeliverKind {
  if (item.kind) return item.kind;
  const ext = extOf(item.name).toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"].includes(ext)) return "image";
  if (["mp3", "wav", "ogg", "oga", "opus", "m4a", "aac", "flac", "weba"].includes(ext)) return "audio";
  if (["mp4", "m4v", "webm", "mov", "ogv"].includes(ext)) return "video";
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv", "json"].includes(ext)) return "document";
  return "other";
}

export function DeliverableGallery({
  message,
  cwd,
  onOpenFile,
}: {
  message: CustomMessage;
  cwd?: string;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
}) {
  const items = useMemo(() => readDeliverableItems(message), [message]);
  const prepared = useMemo(
    () =>
      items.map((item, idx) => ({
        key: item.id || `${item.name}-${idx}`,
        item,
        kind: detectKind(item),
        ...resolveItemPaths(item, cwd),
      })),
    [items, cwd],
  );

  const images = prepared.filter((x) => x.kind === "image" && x.readUrl);
  const audios = prepared.filter((x) => x.kind === "audio" && x.readUrl);
  const videos = prepared.filter((x) => x.kind === "video" && x.readUrl);
  const files = prepared.filter((x) => x.kind !== "image" && x.kind !== "audio" && x.kind !== "video");
  const time = formatMessageTime(message.timestamp);

  if (prepared.length === 0) return null;

  return (
    <div className="dlv-gallery" data-deliverable-gallery="true">
      {images.length > 0 && (
        <div className={images.length > 1 ? "dlv-img-grid is-multi" : "dlv-img-grid"}>
          {images.map(({ key, item, resolved, readUrl, downloadUrl, isRemote }) => {
            const title = item.caption?.trim() || item.name;
            const sizeText = isRemote ? hostOf(readUrl) : formatBytes(item.size);
            return (
              <figure key={key} className="dlv-img-card" style={{ margin: 0 }}>
                <div className="dlv-img-surface">
                  <ImagePreview src={readUrl} alt={title} className="dlv-img-trigger">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="dlv-img-el" src={readUrl} alt={title} loading="lazy" />
                  </ImagePreview>
                  <div className="dlv-img-overlay">
                    {isRemote ? (
                      <a
                        href={readUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dlv-icon-btn"
                        aria-label={`打开原链接 ${title}`}
                        title="打开原链接"
                      >
                        <ExternalLinkIcon />
                      </a>
                    ) : (
                      onOpenFile && resolved && (
                        <button
                          type="button"
                          className="dlv-icon-btn"
                          onClick={() => onOpenFile(resolved)}
                          aria-label={`在右侧预览 ${title}`}
                          title="在右侧预览"
                        >
                          <OpenPanelIcon />
                        </button>
                      )
                    )}
                    <a
                      href={downloadUrl}
                      download={item.name}
                      className="dlv-icon-btn"
                      aria-label={`下载 ${item.name}`}
                      title="下载原图"
                    >
                      <DownloadIcon />
                    </a>
                  </div>
                </div>
                <figcaption className="dlv-img-caption">
                  <span className="dlv-img-title" title={item.name}>{title}</span>
                  {sizeText && <span className="dlv-size">{sizeText}</span>}
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}

      {audios.length > 0 && (
        <div className="dlv-audio-list">
          {audios.map(({ key, item, resolved, readUrl, downloadUrl, isRemote }) => {
            const sizeText = isRemote ? hostOf(readUrl) : formatBytes(item.size);
            return (
              <AudioPlayerCard
                key={key}
                src={readUrl}
                downloadHref={downloadUrl}
                downloadName={item.name}
                title={item.caption?.trim() || item.name}
                subtitle={item.caption ? `${item.name}${sizeText ? ` (${sizeText})` : ""}` : sizeText}
                onOpenFile={onOpenFile && resolved ? () => onOpenFile(resolved) : undefined}
              />
            );
          })}
        </div>
      )}

      {videos.map(({ key, item, resolved, readUrl, downloadUrl, isRemote }) => {
        const title = item.caption?.trim() || item.name;
        const sizeText = isRemote ? undefined : formatBytes(item.size);
        const embed: VideoEmbedInfo = isRemote
          ? (parseVideoEmbed(readUrl) ?? {
              provider: "direct",
              label: "网络视频",
              src: readUrl,
              originalUrl: readUrl,
            })
          : {
              provider: "direct",
              label: "本地视频",
              src: readUrl,
              originalUrl: readUrl,
            };
        return (
          <VideoEmbedCard
            key={key}
            embed={embed}
            title={title}
            sizeText={sizeText}
            downloadHref={embed.provider === "direct" ? downloadUrl : undefined}
            downloadName={item.name}
            onOpenFile={onOpenFile && resolved ? () => onOpenFile(resolved) : undefined}
          />
        );
      })}

      {files.length > 0 && (
        <div className="dlv-file-list">
          {files.map(({ key, item, resolved, downloadUrl }) => {
            const title = item.caption?.trim() || item.name;
            const sizeText = formatBytes(item.size);
            const ext = extOf(item.name);
            const tone = badgeToneClass(ext);
            const sub = item.caption && item.caption.trim() !== item.name
              ? `${item.name}${sizeText ? ` · ${sizeText}` : ""}`
              : sizeText || ext;

            const inner = (
              <>
                <div className={tone ? `dlv-file-badge ${tone}` : "dlv-file-badge"} aria-hidden="true">
                  {ext}
                </div>
                <div className="dlv-file-info">
                  <span className="dlv-file-name" title={title}>{title}</span>
                  <span className="dlv-file-sub">{sub}</span>
                </div>
              </>
            );

            return (
              <div key={key} className="dlv-file-card">
                {onOpenFile && resolved ? (
                  <button
                    type="button"
                    className="dlv-file-open"
                    onClick={() => onOpenFile(resolved)}
                    title={`预览 ${item.name}`}
                  >
                    {inner}
                  </button>
                ) : (
                  <div className="dlv-file-open" style={{ cursor: "default" }}>
                    {inner}
                  </div>
                )}
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={item.name}
                    className="dlv-file-dl"
                    aria-label={`下载 ${item.name}`}
                    title="直接下载"
                  >
                    <DownloadIcon />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}

      {time && <span className="dlv-timestamp">{time}</span>}
    </div>
  );
}
