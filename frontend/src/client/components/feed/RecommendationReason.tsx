import React, { useState } from "react";
import { ChevronDown, ChevronUp, HelpCircle } from "lucide-react";

interface RecommendationReasonProps {
  reason: string;
}

/**
 * Subtle expandable "Why this creator?" explanation component (Section 24).
 */
export const RecommendationReason: React.FC<RecommendationReasonProps> = ({
  reason,
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="reason-box">
      <button
        type="button"
        className="reason-toggle"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <HelpCircle size={13} />
        <span>Why this creator?</span>
        {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
      {expanded && <div className="reason-text">{reason}</div>}
    </div>
  );
};
