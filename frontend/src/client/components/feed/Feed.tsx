import React, { useEffect, useRef, useState } from "react";
import { Bookmark, RefreshCw, User, Users, XCircle } from "lucide-react";
import type { FeedRecommendation } from "../../../types/index.js";
import { VideoPlayer } from "./VideoPlayer.js";
import { CameoLikeButton } from "./CameoLikeButton.js";
import { RecommendationReason } from "./RecommendationReason.js";

interface FeedProps {
  items: FeedRecommendation[];
  likedCreatorIds: Set<string>;
  busyCreatorId: string | null;
  feedRevision: string;
  emptyStateReason?: string;
  loading: boolean;
  onLike: (item: FeedRecommendation) => void;
  onWithdrawLike: (item: FeedRecommendation) => void;
  onSaveCreator: (item: FeedRecommendation) => void;
  onNotInterested: (item: FeedRecommendation) => void;
  onOpenPortfolio: (item: FeedRecommendation) => void;
  onCompletedPlayback: (item: FeedRecommendation) => void;
  onRefresh: () => void;
  onActiveIndexChange: (index: number) => void;
}

export const Feed: React.FC<FeedProps> = ({
  items,
  likedCreatorIds,
  busyCreatorId,
  feedRevision,
  emptyStateReason,
  loading,
  onLike,
  onWithdrawLike,
  onSaveCreator,
  onNotInterested,
  onOpenPortfolio,
  onCompletedPlayback,
  onRefresh,
  onActiveIndexChange,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const cardRefs = useRef<Array<HTMLElement | null>>([]);

  // Intersection Observer tracks currently focused card without disrupting scroll position
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.55) {
            const idx = Number(entry.target.getAttribute("data-index"));
            if (!Number.isNaN(idx)) {
              setActiveIndex(idx);
              onActiveIndexChange(idx);
            }
          }
        }
      },
      { threshold: [0.55] }
    );

    cardRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [items, onActiveIndexChange]);

  if (loading && items.length === 0) {
    return (
      <div className="empty-state">
        <span className="mono-metric" style={{ color: "var(--text-secondary)" }}>
          Ranking eligible network creators...
        </span>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="empty-state">
        <Users size={28} strokeWidth={1.5} />
        <h2 style={{ fontSize: "1.1rem", fontWeight: 500 }}>
          No eligible creators in your network feed
        </h2>
        <p style={{ fontSize: "0.86rem", color: "var(--text-secondary)", lineHeight: 1.5 }}>
          {emptyStateReason ||
            "CAMEO only recommends creators reachable through confirmed acquaintances. Expand your confirmed network or refresh to check again."}
        </p>
        <button type="button" className="btn" onClick={onRefresh}>
          <RefreshCw size={14} /> Refresh Feed
        </button>
      </div>
    );
  }

  return (
    <div className="feed-viewport">
      <div className="feed-header-strip">
        <span>
          {items.length} ELIGIBLE · REV {feedRevision}
        </span>
        <button
          type="button"
          className="btn btn-ghost"
          style={{ padding: "3px 8px", fontSize: "0.72rem" }}
          onClick={onRefresh}
        >
          <RefreshCw size={12} /> Refresh
        </button>
      </div>

      {items.map((item, idx) => {
        const isLiked = likedCreatorIds.has(item.creatorId);
        const isSaved = savedIds.has(item.creatorId);
        const isBusy = busyCreatorId === item.creatorId;

        return (
          <article
            key={`${item.creatorId}:${item.post.id}`}
            ref={(el) => {
              cardRefs.current[idx] = el;
            }}
            data-index={idx}
            className={`feed-card ${activeIndex === idx ? "active-card" : ""}`}
          >
            <VideoPlayer
              post={item.post}
              creatorIdentityEmbedding={item.creator.identityEmbedding}
              discoveryType={item.discoveryType}
              isActive={activeIndex === idx}
              onCompletedPlayback={() => onCompletedPlayback(item)}
            />

            <div className="feed-card-footer">
              <div className="creator-row">
                <div className="creator-identity-block">
                  <div className="creator-name-line">
                    <span className="creator-display-name">
                      {item.creator.displayName}
                    </span>
                    <span className="creator-username">@{item.creator.username}</span>
                  </div>
                  <div className="mutual-line">
                    <Users size={12} />
                    <span>
                      Through <strong>{item.introduction.mutualCreatorName}</strong>
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: "5px 8px" }}
                  onClick={() => onOpenPortfolio(item)}
                  title="Open creator portfolio"
                >
                  <User size={14} />
                  Portfolio
                </button>
              </div>

              <div className="card-actions-row">
                <CameoLikeButton
                  liked={isLiked}
                  busy={isBusy}
                  onClick={() => (isLiked ? onWithdrawLike(item) : onLike(item))}
                />

                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "7px 10px" }}
                    onClick={() => {
                      setSavedIds((prev) => new Set(prev).add(item.creatorId));
                      onSaveCreator(item);
                    }}
                    title="Save creator"
                  >
                    <Bookmark size={14} fill={isSaved ? "currentColor" : "none"} />
                    {isSaved ? "Saved" : "Save"}
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: "7px 9px" }}
                    onClick={() => onNotInterested(item)}
                    title="Not interested"
                  >
                    <XCircle size={14} />
                  </button>
                </div>
              </div>

              <RecommendationReason reason={item.reason} />
            </div>
          </article>
        );
      })}
    </div>
  );
};
