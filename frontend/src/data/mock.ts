import { clip, designAsset } from './media'
import type { Acquaintance, Cameo, Creator, FeedVideo, Message, Platform, TrailerConcept } from './types'

export const acquaintances: Acquaintance[] = [
  { id: 'maya', name: 'Maya Lin', handle: '@maya.lin' },
  { id: 'kofi', name: 'Kofi Adel', handle: '@kofi.studio' },
  { id: 'jules', name: 'Jules Kim', handle: '@jules.k' },
  { id: 'jamie', name: 'Jamie Cruz', handle: '@jamie.cruz' },
  { id: 'morgan', name: 'Morgan Ellis', handle: '@morgan.ellis' },
  { id: 'taylor', name: 'Taylor Chen', handle: '@taylor.chen' },
]

interface PostSeed {
  slug: string
  caption: string
  platform: Platform
}

interface CreatorSeed extends Omit<Creator, 'avatar' | 'portfolioIds'> {
  posts: PostSeed[]
}

const seeds: CreatorSeed[] = [
  {
    id: 'jules',
    name: 'Jules Kim',
    handle: '@jules.k',
    bio: 'Builds digital sets from familiar streets, late light and reflective surfaces.',
    disciplines: ['3D motion design', 'Cinematic filmmaking'],
    platforms: ['tiktok', 'instagram'],
    mutualIds: ['maya', 'taylor'],
    interests: ['Practical textures', 'Mixed-media title sequences'],
    posts: [
      { slug: 'rooftops', platform: 'tiktok', caption: 'The last strip of light above the roof. Timing the next cut to the city instead of the beat.' },
      { slug: 'rooftop-pair', platform: 'instagram', caption: 'Two silhouettes and the last of the rooftop light. A location study for a film after dark.' },
      { slug: 'motion-grid', platform: 'instagram', caption: 'A study in repeating forms. The interesting part is where the grid starts to fall apart.' },
    ],
  },
  {
    id: 'sora',
    name: 'Sora Vega',
    handle: '@sora.v',
    bio: 'Photographs organic shapes and the little textures that disappear in a wide shot.',
    disciplines: ['Nature photography', 'Macro cinematography'],
    platforms: ['instagram'],
    mutualIds: ['kofi'],
    interests: ['Field recordings', 'Projection on natural materials'],
    posts: [
      { slug: 'moss', platform: 'instagram', caption: 'Spent the afternoon at ground level. The forest looks like a different planet from here.' },
      { slug: 'waterfall', platform: 'instagram', caption: 'A slow hold on moving water. Looking for shapes that never quite repeat.' },
    ],
  },
  {
    id: 'nina',
    name: 'Nina Bell',
    handle: '@nina.loft',
    bio: 'Designs streetwear and makes short fashion studies about how clothes sit and move.',
    disciplines: ['Streetwear design', 'Fashion direction'],
    platforms: ['instagram', 'tiktok'],
    mutualIds: ['maya', 'morgan'],
    interests: ['Small capsule films', 'Architectural locations'],
    posts: [
      { slug: 'streetwear', platform: 'instagram', caption: 'Trying a wider silhouette with one hard light. The fabric gets its own close-up this time.' },
      { slug: 'power-stance', platform: 'tiktok', caption: 'Movement test for the next lookbook. Keeping the styling quiet so the cut does the work.' },
    ],
  },
  {
    id: 'tomas',
    name: 'Tomás Rivera',
    handle: '@tomas.reel',
    bio: 'Produces sample-based music and saves the mechanical sounds most people edit out.',
    disciplines: ['Music production', 'Sound design'],
    platforms: ['tiktok', 'instagram'],
    mutualIds: ['jules'],
    interests: ['Loop animation', 'Original scores for shorts'],
    posts: [
      { slug: 'vinyl', platform: 'tiktok', caption: 'The little wobble at the start is staying. Pulling a rhythm from the feel of a record.' },
      { slug: 'mixer', platform: 'instagram', caption: 'Two bars on the desk. Going for a track that still leaves room for a picture.' },
    ],
  },
  {
    id: 'riley',
    name: 'Riley James',
    handle: '@riley.pattern',
    bio: 'Collects printed ephemera and turns it into identities, posters and moving objects.',
    disciplines: ['Graphic design', 'Art direction'],
    platforms: ['instagram', 'tiktok'],
    mutualIds: ['morgan'],
    interests: ['Zines', 'Handmade title cards'],
    posts: [
      { slug: 'collage', platform: 'instagram', caption: 'The photocopy seams were supposed to disappear. Leaving them in made the whole frame better.' },
      { slug: 'ink', platform: 'tiktok', caption: 'A tiny experiment in making an opening title out of black ink and a glass of water.' },
    ],
  },
  {
    id: 'alex',
    name: 'Alex Moreno',
    handle: '@alex.frames',
    bio: 'Shoots handheld city portraits, short dance films and quiet studies in available light.',
    disciplines: ['Cinematic filmmaking'],
    platforms: ['tiktok', 'instagram'],
    mutualIds: ['jamie'],
    interests: ['One-take dance films', 'Blue-hour portraits'],
    posts: [
      { slug: 'city-dusk', platform: 'tiktok', caption: 'The skyline goes blue before the signs come on. Held the shot for that minute in between.' },
      { slug: 'soft-blue', platform: 'instagram', caption: 'Portrait test with one source and a slow move. Looking for the frame between poses.' },
    ],
  },
  {
    id: 'iman',
    name: 'Iman Patel',
    handle: '@iman.walks',
    bio: 'Walks the same blocks at different hours to see how weather changes the composition.',
    disciplines: ['Street photography'],
    platforms: ['instagram', 'tiktok'],
    mutualIds: ['jamie', 'maya'],
    interests: ['Night walks', 'Photo essays'],
    posts: [
      { slug: 'puddle', platform: 'instagram', caption: 'A rain reflection made the whole block look upside down. Worth getting my shoes wet.' },
      { slug: 'neon-street', platform: 'tiktok', caption: 'A color study on night signs before the last train home.' },
    ],
  },
  {
    id: 'eli',
    name: 'Eli Nguyen',
    handle: '@eli.sections',
    bio: 'Makes visual notes on the parts of a building that guide your eye through a space.',
    disciplines: ['Architecture', 'Spatial design'],
    platforms: ['instagram', 'tiktok'],
    mutualIds: ['kofi', 'maya'],
    interests: ['Light studies', 'Architectural location scouting'],
    posts: [
      { slug: 'glass-tower', platform: 'instagram', caption: 'A facade that reads as one flat plane until a cloud goes by.' },
      { slug: 'city-lines', platform: 'tiktok', caption: 'Keeping the camera vertical made these competing lines rhyme.' },
    ],
  },
  {
    id: 'bea',
    name: 'Bea Okafor',
    handle: '@bea.ink',
    bio: 'Draws interiors and objects, then breaks them into layers for short animations.',
    disciplines: ['Digital illustration', '2D animation'],
    platforms: ['tiktok', 'instagram'],
    mutualIds: ['taylor'],
    interests: ['Animated editorial', 'Projections'],
    posts: [
      { slug: 'stylus', platform: 'tiktok', caption: 'Working big first, then putting the little imperfect corners back in.' },
      { slug: 'paper-study', platform: 'instagram', caption: 'Trying the shapes on paper before making the next animated loop.' },
    ],
  },
  {
    id: 'ren',
    name: 'Ren Ito',
    handle: '@ren.loop',
    bio: 'Builds small visual systems that respond to timing, movement and everyday textures.',
    disciplines: ['Creative coding', 'Generative art'],
    platforms: ['tiktok', 'instagram'],
    mutualIds: ['taylor', 'kofi'],
    interests: ['Audio-reactive visuals', 'Procedural patterns'],
    posts: [
      { slug: 'terminal', platform: 'tiktok', caption: 'A quick look at the sketch behind the loop. Three parameters made enough room to play.' },
      { slug: 'chrome', platform: 'instagram', caption: 'Recording the reflections to see how much movement one material can make.' },
      { slug: 'color-loop', platform: 'instagram', caption: 'A test that shifts its palette at the seam. Looking for a loop you can watch without spotting the join.' },
    ],
  },
  {
    id: 'dani',
    name: 'Dani Santos',
    handle: '@dani.table',
    bio: 'Shoots ingredients like characters, with patient close-ups and texture-first lighting.',
    disciplines: ['Food cinematography', 'Prop styling'],
    platforms: ['tiktok', 'instagram'],
    mutualIds: ['morgan', 'jamie'],
    interests: ['Tabletop motion tests', 'Recipe shorts'],
    posts: [
      { slug: 'iced-coffee', platform: 'tiktok', caption: 'The first drop takes longer than you think. Backlighting made the layers worth the wait.' },
      { slug: 'latte-art', platform: 'instagram', caption: 'I held the camera still and let the pour draw its own line.' },
    ],
  },
]

export const creators: Creator[] = seeds.map(({ posts, ...creator }) => ({
  ...creator,
  avatar: designAsset(`${creator.id}.jpg`),
  portfolioIds: posts.map(({ slug }) => slug),
}))

// Rotate through the creators before showing the next post from each portfolio.
const longestPortfolio = Math.max(...seeds.map(({ posts }) => posts.length))

export const feedVideos: FeedVideo[] = Array.from({ length: longestPortfolio }, (_, index) =>
  seeds.flatMap(({ id, posts, mutualIds, disciplines }) => {
    const post = posts[index]
    if (!post) return []
    const { slug, caption, platform } = post
    return [{ id: slug, creatorId: id, mutualId: mutualIds[0], caption, platform, category: disciplines[0], ...clip(slug) }]
  }),
).flat()

export const getCreator = (id: string) => creators.find((creator) => creator.id === id)
export const getAcquaintance = (id: string) => acquaintances.find((contact) => contact.id === id)

interface ConceptSeed {
  id: string
  title: string
  synopsis: string
  roles: string[]
  frames: [string, string][]
  durationSeconds: number
  clipSlug?: string
}

function concept({ id, title, synopsis, roles, frames, durationSeconds, clipSlug = id }: ConceptSeed): TrailerConcept {
  const media = clip(clipSlug)
  return {
    id, title, synopsis, roles, durationSeconds,
    poster: media.poster,
    storyboard: frames.map(([slug, caption]) => ({ image: clip(slug).poster, caption })),
    videoUrl: media.videoUrl,
  }
}

export const trailerConcepts = {
  afterHours: concept({
    id: 'after-hours',
    title: 'After Hours',
    synopsis: 'As the city winds down, familiar downtown architecture transforms into a surreal gallery of reflective chrome sculptures.',
    roles: ['You · Cinematography and field sound', 'Jules · 3D sculptures and motion design'],
    frames: [
      ['city-dusk', 'Establish the city at blue hour.'],
      ['glass-tower', 'Find a reflection that starts to look impossible.'],
      ['chrome', 'Reveal the refracted chrome forms.'],
    ],
    durationSeconds: 18,
  }),
  threadTheory: concept({
    id: 'thread-theory',
    title: 'Thread Theory',
    synopsis: 'An experimental streetwear film uses architectural compositions, fabric movement and editorial close-ups to introduce a new silhouette.',
    roles: ['You · Camera and edit', 'Nina · Design and styling'],
    frames: [
      ['city-lines', 'Open on a rigid architectural grid.'],
      ['streetwear', 'Follow the fabric as the silhouette loosens.'],
      ['thread-theory', 'Close on a still editorial pose.'],
    ],
    durationSeconds: 15,
  }),
  organicSystems: concept({
    id: 'organic-systems',
    title: 'Organic Systems',
    synopsis: 'Macro images of organic patterns evolve into procedural digital artwork in a shifting audiovisual study.',
    roles: ['You · Procedural visuals and edit', 'Sora · Macro photography and field textures'],
    frames: [
      ['moss', 'Begin with the texture of a forest floor.'],
      ['waterfall', 'Lift the rhythms from moving water.'],
      ['organic-systems', 'Let the forms shift into a digital pattern.'],
    ],
    durationSeconds: 18,
  }),
  soundInMotion: concept({
    id: 'sound-in-motion',
    title: 'Sound in Motion',
    synopsis: 'Abstract sculptures bend, stretch and pulse in sync with a sample-based soundtrack.',
    roles: ['You · Motion graphics and edit', 'Tomás · Original soundtrack and recording'],
    frames: [
      ['vinyl', 'Cue a record and start with an isolated loop.'],
      ['motion-grid', 'Build repeating shapes around the downbeat.'],
      ['sound-in-motion', 'Resolve as the last shape lands on the final note.'],
    ],
    durationSeconds: 15,
  }),
}

function makeMessages(thread: string, now: number, items: [Message['sender'], string][]): Message[] {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  return items.map(([sender, text], index) => ({
    id: `${thread}-seed-${index}`,
    sender,
    text,
    timestamp: new Date(Math.max(startOfToday, now - (items.length - index) * 60_000)).toISOString(),
  }))
}

const additionalConcepts = {
  riley: concept({
    id: 'print-run',
    title: 'Print Run',
    synopsis: 'Cut-up type and photocopy textures come together in a short handmade title sequence.',
    roles: ['You · Editing and stop motion', 'Riley · Lettering and collage'],
    frames: [
      ['paper-study', 'Sketch a few handwritten title cards.'],
      ['collage', 'Build the cut-out composition one piece at a time.'],
      ['ink', 'Let black ink interrupt the final image.'],
    ],
    clipSlug: 'collage',
    durationSeconds: 8.384,
  }),
  alex: concept({
    id: 'between-takes',
    title: 'Between Takes',
    synopsis: 'Two cameras follow a neighborhood from the blue hour skyline down to the last lights on the street.',
    roles: ['You · Camera direction and edit', 'Alex · Available-light cinematography'],
    frames: [
      ['city-dusk', 'Open above the city just as the light goes blue.'],
      ['soft-blue', 'Hold on a quiet portrait in the same palette.'],
      ['neon-street', 'Follow the storefront lights into the night.'],
    ],
    clipSlug: 'city-dusk',
    durationSeconds: 10,
  }),
  ren: concept({
    id: 'signal-loop',
    title: 'Signal Loop',
    synopsis: 'A sequence of repeating city shapes dissolves into a generative pattern that responds to the field recording.',
    roles: ['You · Field recording and edit', 'Ren · Procedural animation'],
    frames: [
      ['city-lines', 'Collect repeating shapes in the skyline.'],
      ['motion-grid', 'Translate those lines into a digital system.'],
      ['color-loop', 'Shift the palette with the rhythm of the soundtrack.'],
    ],
    clipSlug: 'color-loop',
    durationSeconds: 10,
  }),
  dani: concept({
    id: 'first-pour',
    title: 'First Pour',
    synopsis: 'A tiny tabletop film follows a coffee pour from first drop to final swirl, scored with the sounds of the kitchen.',
    roles: ['You · Field sound and edit', 'Dani · Tabletop camera and styling'],
    frames: [
      ['iced-coffee', 'Backlight the first drop in the glass.'],
      ['latte-art', 'Cut close to follow the shape of the pour.'],
    ],
    clipSlug: 'iced-coffee',
    durationSeconds: 10,
  }),
}

export const reciprocates = ['alex', 'ren', 'dani']

export function makeCameo(creatorId: string, matchedAt: string): Cameo | undefined {
  const creator = getCreator(creatorId)
  const matchConcept = (additionalConcepts as Partial<Record<string, TrailerConcept>>)[creatorId]
  if (!creator || !matchConcept) return undefined

  return {
    id: creatorId,
    creatorId,
    mutualId: creator.mutualIds[0],
    matchedAt,
    introductionStatus: 'new',
    messages: [],
    concept: matchConcept,
    trailer: { status: 'idle' },
  }
}

export function seedCameos(now: number): Cameo[] {
  const matchedAt = new Date(now - 2 * 24 * 60 * 60 * 1_000).toISOString()
  return [
    {
      id: 'jules', creatorId: 'jules', mutualId: 'maya', matchedAt,
      introductionStatus: 'introduced', trailer: { status: 'completed' },
      concept: trailerConcepts.afterHours,
      messages: makeMessages('jules', now, [
        ['mutual', 'Putting us in a group for the rooftop film. You both make the city look a little unreal.'],
        ['creator', 'Saw Maya connected us. Loved your rooftop cuts—could we do a group shoot Thursday dusk?'],
        ['you', 'Thursday works. I can bring the 16mm lens and an analog field recorder.'],
        ['creator', 'Perfect. Let’s plan the lighting test with Maya in this thread.'],
      ]),
    },
    {
      id: 'sora', creatorId: 'sora', mutualId: 'kofi', matchedAt,
      introductionStatus: 'introduced', trailer: { status: 'idle' },
      concept: trailerConcepts.organicSystems,
      messages: makeMessages('sora', now, [
        ['mutual', 'Sora, this is the filmmaker I mentioned. The macro footage and the motion tests could work together.'],
        ['creator', 'I have moss and water studies ready. Want to start from the shapes in the ripples?'],
        ['you', 'Yes. Let’s use the stills for the mood board and start with a 15-second cut.'],
      ]),
    },
    {
      id: 'nina', creatorId: 'nina', mutualId: 'maya', matchedAt,
      introductionStatus: 'introduced', trailer: { status: 'idle' },
      concept: trailerConcepts.threadTheory,
      messages: makeMessages('nina', now, [
        ['mutual', 'Here’s the group for Nina’s capsule film. Give me a shout if you want a hand with the shot list.'],
        ['creator', 'Let’s start with the stairwell footage. I want to see how the hem moves against those straight lines.'],
      ]),
    },
    {
      id: 'tomas', creatorId: 'tomas', mutualId: 'jules', matchedAt,
      introductionStatus: 'pending', introductionReadyAt: now + 30_000, trailer: { status: 'idle' },
      concept: trailerConcepts.soundInMotion,
      messages: [],
    },
    {
      id: 'riley', creatorId: 'riley', mutualId: 'morgan', matchedAt,
      introductionStatus: 'new', trailer: { status: 'idle' },
      concept: additionalConcepts.riley,
      messages: [],
    },
  ]
}
