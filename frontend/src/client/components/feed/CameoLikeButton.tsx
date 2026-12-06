import React from "react";
import { Sparkles, Check } from "lucide-react";

interface CameoLikeButtonProps {
  liked: boolean;
  busy: boolean;
  onClick: () => void;
}

export const CameoLikeButton: React.FC<CameoLikeButtonProps> = ({
  liked,
  busy,
  onClick,
}) => {
  return (
    <button
      type="button"
      className={`cameo-like-btn ${liked ? "liked" : ""}`}
      disabled={busy}
      onClick={onClick}
      aria-pressed={liked}
    >
      {liked ? <Check size={15} /> : <Sparkles size={15} />}
      {liked ? "Interest Sent" : "Collaborate"}
    </button>
  );
};
