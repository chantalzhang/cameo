import { useId } from 'react'
import type { Platform } from '../data/types'

const tiktokPath = 'M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89c0-1.59 1.29-2.89 2.89-2.89.28 0 .54.04.79.1v-3.5a6.37 6.37 0 0 0-.79-.05A6.34 6.34 0 0 0 3.15 15.2a6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.34-6.34V8.73a8.19 8.19 0 0 0 4.76 1.52v-3.4a4.85 4.85 0 0 1-1-.16z'

export function PlatformIcon({ platform, size = 16 }: { platform: Platform; size?: number }) {
  const gradient = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0" aria-hidden="true">
      {platform === 'tiktok' ? (
        <>
          <path d={tiktokPath} fill="#25f4ee" transform="translate(-.7 -.4)" />
          <path d={tiktokPath} fill="#fe2c55" transform="translate(.7 .4)" />
          <path d={tiktokPath} fill="#fff" />
        </>
      ) : (
        <>
          <defs>
            <linearGradient id={gradient} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#f56040" />
              <stop offset="35%" stopColor="#e1306c" />
              <stop offset="70%" stopColor="#c13584" />
              <stop offset="100%" stopColor="#405de6" />
            </linearGradient>
          </defs>
          <g fill="none" stroke={`url(#${gradient})`} strokeWidth="2" strokeLinecap="round">
            <rect x="2" y="2" width="20" height="20" rx="5" />
            <circle cx="12" cy="12" r="4" />
          </g>
          <circle cx="17.5" cy="6.5" r="1" fill={`url(#${gradient})`} />
        </>
      )}
    </svg>
  )
}
