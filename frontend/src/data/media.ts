const mediaAsset = (filename: string) => `${import.meta.env.BASE_URL}media/${filename}`

export const designAsset = (name: string) => `${import.meta.env.BASE_URL}design/${name}`

/** Original stock pages for the fictional platform posts in the demo. */
const sourceUrls: Record<string, string> = {
  'chrome': 'https://www.pexels.com/video/silver-foil-fringe-curtain-10721188/',
  'city-dusk': 'https://www.pexels.com/video/modern-skyscrapers-at-dusk-35677402/',
  'city-lines': 'https://www.pexels.com/video/vertical-shot-of-a-tall-buildings-7168432/',
  'collage': 'https://www.pexels.com/video/different-picture-cut-outs-7598832/',
  'color-loop': 'https://www.pexels.com/video/close-up-of-a-colorful-geometric-pattern-in-motion-16029654/',
  'glass-tower': 'https://www.pexels.com/video/low-angle-view-of-a-glass-building-in-mexico-city-13881782/',
  'iced-coffee': 'https://www.pexels.com/video/a-person-pouring-milk-on-a-glass-of-iced-coffee-9008406/',
  'ink': 'https://www.pexels.com/video/black-paint-dropping-on-water-7565637/',
  'latte-art': 'https://www.pexels.com/video/a-barista-making-latte-art-9046229/',
  'mixer': 'https://www.pexels.com/video/a-dj-using-a-controller-to-play-music-7424071/',
  'moss': 'https://www.pexels.com/video/a-green-moss-in-a-tree-trunk-5873319/',
  'motion-grid': 'https://www.pexels.com/video/3d-geometric-pattern-in-motion-15283162/',
  'neon-street': 'https://www.pexels.com/video/nighttime-street-scene-with-neon-signs-32013493/',
  'paper-study': 'https://www.pexels.com/video/a-person-writing-in-calligraphy-8714744/',
  'power-stance': 'https://www.pexels.com/video/a-woman-posing-outside-on-a-sunny-day-8027277/',
  'puddle': 'https://www.pexels.com/video/reflective-street-scene-with-urban-movement-31983533/',
  'rooftop-pair': 'https://www.pexels.com/video/silhouettes-at-sunset-overlooking-cityscape-33618503/',
  'rooftops': 'https://www.pexels.com/video/a-man-holding-a-camera-on-a-rooftop-16162317/',
  'soft-blue': 'https://www.pexels.com/video/moody-dramatic-portrait-with-soft-blue-lighting-35088542/',
  'streetwear': 'https://www.pexels.com/video/person-dancing-in-the-street-4540392/',
  'stylus': 'https://www.pexels.com/video/a-person-drawing-on-a-digital-tablet-8005688/',
  'terminal': 'https://www.pexels.com/video/person-encoding-on-a-laptop-5925283/',
  'vinyl': 'https://www.pexels.com/video/vintage-vinyl-record-spinning-on-turntable-36056989/',
  'waterfall': 'https://www.pexels.com/video/water-cascading-on-mossy-rocks-9134655/',
}

export function clip(slug: string) {
  return {
    videoUrl: mediaAsset(`${slug}.mp4`),
    poster: mediaAsset(`${slug}.jpg`),
    sourceUrl: sourceUrls[slug],
  }
}
