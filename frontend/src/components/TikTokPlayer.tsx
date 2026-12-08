import { Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

const origin = 'https://www.tiktok.com'

export default function TikTokPlayer({ src, title, warming }: { src: string; title: string; warming: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)

  function send(type: 'mute' | 'unMute' | 'play' | 'pause') {
    frame.current?.contentWindow?.postMessage({ 'x-tiktok-player': true, type }, origin)
  }

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow || event.data?.['x-tiktok-player'] !== true) return
      if (event.data.type === 'onPlayerReady') setReady(true)
      if (event.data.type === 'onStateChange' && [0, 1, 2].includes(event.data.value)) setPlaying(event.data.value === 1)
      if (event.data.type === 'onPlayerError') setPlaying(false)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  useEffect(() => {
    if (!ready) return
    if (warming) {
      send('mute')
      send('pause')
    } else {
      send('unMute')
      send('play')
    }
  }, [ready, warming])

  // The tutorial may load the iframe early, but playback starts only after dismissal.
  const playerSource = useRef(warming ? src.replace('autoplay=1', 'autoplay=0') : src)

  return (
    <>
      <iframe ref={frame} className="feed-live-player" src={playerSource.current} title={title}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        sandbox="allow-scripts allow-same-origin allow-popups" scrolling="no" allowFullScreen />
      <button className="feed-tiktok-playback" type="button"
        aria-label={playing ? 'Pause TikTok video' : 'Play TikTok video'}
        onClick={() => {
          if (playing) send('pause')
          else { send('unMute'); send('play') }
        }}>
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
      </button>
    </>
  )
}
