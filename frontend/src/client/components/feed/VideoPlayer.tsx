import React, { useEffect, useState } from "react";
import { ExternalLink, Film, Play, Square } from "lucide-react";
import type { DiscoveryType, VideoPost } from "../../../types/index.js";
import { CreativeDNA } from "../dna/CreativeDNA.js";

interface VideoPlayerProps {
  post: VideoPost;
  creatorIdentityEmbedding: number[];
  discoveryType: DiscoveryType;
  isActive: boolean;
  onCompletedPlayback?: () => void;
}

/**
 * Provider-abstracted embedded video player (Section 23).
 * - Never downloads or rehosts media; delegates playback to official TikTok / Instagram embed URLs.
 * - Validates TikTok postMessage origins when official embed is mounted.
 * - Defaults to a clean, zero-broken-iframe monochrome metadata & Creative DNA stage for local/offline
 *   demos with 1-click official embed mount and original permalink attribution.
 */
export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  post,
  creatorIdentityEmbedding,
  discoveryType,
  isActive,
  onCompletedPlayback,
}) => {
  const [mountOfficialEmbed, setMountOfficialEmbed] = useState(false);
  const [embedUnavailable, setEmbedUnavailable] = useState(false);

  // Origin-validated TikTok Embed Player postMessage listener (only when TikTok embed is mounted)
  useEffect(() => {
    if (!mountOfficialEmbed || post.platform !== "tiktok") return;

    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin !== "https://www.tiktok.com" &&
        event.origin !== "https://tiktok.com"
      ) {
        return;
      }
      const data = event.data as Record<string, unknown> | null;
      if (!data || data["x-tiktok-player"] !== true) return;
      if (data.type === "onStateChange" && data.value === 0) {
        onCompletedPlayback?.();
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [mountOfficialEmbed, post.platform, onCompletedPlayback]);

  // Clean up active embedded iframe when card leaves viewport (limited active embedded players)
  useEffect(() => {
    if (!isActive && mountOfficialEmbed) {
      setMountOfficialEmbed(false);
    }
  }, [isActive, mountOfficialEmbed]);

  const platformLabel = post.platform === "tiktok" ? "TikTok" : "Instagram Reels";

  return (
    <div className="video-stage">
      {/* Top attribution & discovery badge */}
      <div className="video-top-meta">
        <span className="platform-pill">
          <Film size={12} />
          {platformLabel}
          {post.duration ? ` · ${post.duration}s` : ""}
        </span>
        <span className="discovery-pill">{discoveryType}</span>
      </div>

      {/* Official external embed iframe when explicitly mounted */}
      {mountOfficialEmbed && post.playbackAvailable && !embedUnavailable && (
        <iframe
          className="video-embed-frame"
          src={post.embedUrl}
          title={`${platformLabel} official embed ${post.externalId}`}
          allow="encrypted-media; picture-in-picture"
          sandbox="allow-scripts allow-same-origin allow-popups"
          onError={() => setEmbedUnavailable(true)}
        />
      )}

      {/* Clean monochrome vertical preview stage (never fabricates media or breaks offline) */}
      {!mountOfficialEmbed && (
        <div className="video-center-preview">
          <CreativeDNA
            vector={creatorIdentityEmbedding}
            variant="identity"
            size={156}
          />
          <p className="video-caption-excerpt">
            {post.caption || "Creator-confirmed work indexed via official platform metadata."}
          </p>
          {post.creativeTags.length > 0 && (
            <div className="video-tags-row">
              {post.creativeTags.slice(0, 5).map((tag) => (
                <span key={tag} className="tag-chip">
                  {tag}
                </span>
              ))}
            </div>
          )}
          <span
            className="mono-metric"
            style={{ color: "var(--text-muted)", fontSize: "0.68rem" }}
          >
            EXTERNAL HOST · METADATA CONFIDENCE {(post.metadataConfidence * 100).toFixed(0)}%
          </span>
        </div>
      )}

      {/* Official embed toggle + required platform attribution permalink */}
      <div className="video-bottom-controls">
        {post.playbackAvailable ? (
          <button
            type="button"
            className="embed-action-link"
            onClick={() => {
              setEmbedUnavailable(false);
              setMountOfficialEmbed((v) => !v);
            }}
          >
            {mountOfficialEmbed ? (
              <>
                <Square size={11} /> Close Embed
              </>
            ) : (
              <>
                <Play size={11} /> Official {post.platform === "tiktok" ? "TikTok" : "IG"} Embed
              </>
            )}
          </button>
        ) : (
          <span className="embed-action-link">Playback Unavailable</span>
        )}

        <a
          href={post.permalink}
          target="_blank"
          rel="noopener noreferrer"
          className="embed-action-link"
        >
          View on {post.platform === "tiktok" ? "TikTok" : "Instagram"}
          <ExternalLink size={11} />
        </a>
      </div>
    </div>
  );
};
