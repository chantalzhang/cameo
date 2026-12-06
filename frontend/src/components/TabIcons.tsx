export function FeedTabIcon() {
  return (
    <svg className="tab-feed-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      <g className="tab-clapper-arm">
        <path d="M3 5h17a1 1 0 0 1 1 1v3H3Z" />
        <path d="m7 5 3 4m4-4 3 4" />
      </g>
      <path className="tab-clap-spark" d="M22 4V1.5m2.5 4.5 1.8-1.7M25 9h2.5" />
    </svg>
  )
}

export function MatchesTabIcon() {
  return (
    <svg className="tab-matches-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <g className="tab-match-person tab-match-person--left">
        <circle cx="6.5" cy="9" r="2.7" />
        <path d="M2 21v-2a4 4 0 0 1 4-4h1a4 4 0 0 1 4 4v2" />
      </g>
      <g className="tab-match-person tab-match-person--right">
        <circle cx="17.5" cy="9" r="2.7" />
        <path d="M13 21v-2a4 4 0 0 1 4-4h1a4 4 0 0 1 4 4v2" />
      </g>
      <path className="tab-match-spark" d="M12 0v2.5M7.5 2.5l1.7 1.8m7.3-1.8-1.7 1.8" />
    </svg>
  )
}
