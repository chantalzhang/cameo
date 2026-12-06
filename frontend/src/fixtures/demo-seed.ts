import type { CameoRecommendationEngine } from "../services/recommendation/engine.js";

/**
 * Clearly labeled deterministic development & demonstration fixtures (Section 33 & 37).
 *
 * Graph topology for the 12-step hackathon demonstration:
 * - Demo User 1: `maya_chen` (Filmmaker / Cinematographer)
 * - Direct confirmed acquaintances of Maya: `jamie_lin`, `taylor_brooks`, `alex_rivera`
 * - Second-degree eligible creators reachable through Maya's acquaintances:
 *   - Through Jamie: `kai_motion` (Motion Designer), `sora_vfx` (Motion Graphics & 3D), `devon_sound` (Music Producer)
 *   - Through Taylor: `lena_frames` (Experimental Animator), `nadia_photo` (Editorial Photographer), `eli_code` (Creative Coder)
 *   - Through Alex: `marcus_beats` (Music Producer & Scoring), `clara_atelier` (Fashion Designer), `theo_type` (Graphic Designer)
 * - Intentionally excluded creators (for social graph & safety verification):
 *   - `stranger_vfx`: Highly relevant motion designer with NO confirmed acquaintance path
 *   - `youth_animator`: Minor cohort creator (age-appropriate discovery safeguard)
 */
export function seedDemoFixtures(engine: CameoRecommendationEngine): void {
  const now = Date.now();
  const daysAgo = (d: number) => new Date(now - d * 24 * 3600 * 1000).toISOString();
  const unixDaysAgo = (d: number) => Math.floor((now - d * 24 * 3600 * 1000) / 1000);

  // 1. Primary Demo Creator — Filmmaker / Cinematographer
  engine.creators.upsertCreator({
    creatorId: "maya_chen",
    username: "maya.cinema",
    displayName: "Maya Chen",
    bio: "Independent filmmaker and cinematographer shooting moody 35mm architectural short films and visual essays.",
    location: "Brooklyn, NY",
    creativeDisciplines: ["filmmaking", "cinematography"],
    creativeStyles: ["minimalist", "atmospheric", "monochrome", "architectural"],
    offeredCapabilities: ["cinematography", "directing", "color grading", "visual storytelling"],
    desiredCapabilities: ["motion design", "music production", "sound design"],
    desiredProjectFormats: ["short films", "music videos", "visual essays"],
    collaborationIntentText: "Seeking motion designers for title sequences and musicians for atmospheric short film scores.",
  });

  // 2. Confirmed First-Degree Acquaintances (Introducers)
  engine.creators.upsertCreator({
    creatorId: "jamie_lin",
    username: "jamie.lin",
    displayName: "Jamie Lin",
    bio: "Creative producer connecting indie filmmakers, motion studios, and composers across NYC.",
    location: "New York, NY",
    creativeDisciplines: ["producing", "storytelling"],
    creativeStyles: ["minimalist", "documentary"],
    offeredCapabilities: ["producing", "creative direction"],
    desiredCapabilities: ["cinematography", "graphic design"],
    desiredProjectFormats: ["short films", "brand films"],
    collaborationIntentText: "Producing independent short films and visual campaigns.",
  });

  engine.creators.upsertCreator({
    creatorId: "taylor_brooks",
    username: "taylor.b",
    displayName: "Taylor Brooks",
    bio: "Art director and gallery curator working with experimental animators and editorial photographers.",
    location: "Los Angeles, CA",
    creativeDisciplines: ["art direction", "photography"],
    creativeStyles: ["editorial", "experimental"],
    offeredCapabilities: ["art direction", "curation"],
    desiredCapabilities: ["animation", "creative coding"],
    desiredProjectFormats: ["installations", "fashion campaigns"],
    collaborationIntentText: "Curating collaborative multimedia installations.",
  });

  engine.creators.upsertCreator({
    creatorId: "alex_rivera",
    username: "alex.rivera",
    displayName: "Alex Rivera",
    bio: "Independent studio manager and sound engineer working with composers and designers.",
    location: "Chicago, IL",
    creativeDisciplines: ["sound design", "producing"],
    creativeStyles: ["tactile", "analog"],
    offeredCapabilities: ["mixing", "studio engineering"],
    desiredCapabilities: ["filmmaking", "fashion design"],
    desiredProjectFormats: ["music videos", "live sessions"],
    collaborationIntentText: "Connecting recording artists with visual directors.",
  });

  // 3. Second-Degree Eligible Creators
  engine.creators.upsertCreator({
    creatorId: "kai_motion",
    username: "kai.mograph",
    displayName: "Kai Sato",
    bio: "Motion designer crafting stark kinetic typography, architectural title sequences, and procedural 3D visual effects.",
    location: "Brooklyn, NY",
    creativeDisciplines: ["motion design", "motion graphics"],
    creativeStyles: ["minimalist", "architectural", "monochrome", "kinetic"],
    offeredCapabilities: ["motion design", "motion graphics", "title sequences", "visual effects"],
    desiredCapabilities: ["cinematography", "filmmaking", "sound design"],
    desiredProjectFormats: ["short films", "music videos", "title sequences"],
    collaborationIntentText: "Looking for cinematographers and directors to build bespoke title sequences and VFX for short films.",
  });

  engine.creators.upsertCreator({
    creatorId: "sora_vfx",
    username: "sora.vfx",
    displayName: "Sora Lindqvist",
    bio: "3D motion designer and Houdini compositor specializing in monochrome particle simulations and sculptural titles.",
    location: "London, UK",
    creativeDisciplines: ["motion design", "vfx"],
    creativeStyles: ["atmospheric", "minimalist", "experimental"],
    offeredCapabilities: ["motion design", "3d visual effects", "compositing", "houdini"],
    desiredCapabilities: ["filmmaking", "cinematography", "music production"],
    desiredProjectFormats: ["short films", "visual essays", "music videos"],
    collaborationIntentText: "Seeking indie filmmakers needing atmospheric VFX integration and kinetic title design.",
  });

  engine.creators.upsertCreator({
    creatorId: "marcus_beats",
    username: "marcus.score",
    displayName: "Marcus Vance",
    bio: "Film composer and analog synth music producer creating sparse, moody soundtracks and spatial soundscapes.",
    location: "Brooklyn, NY",
    creativeDisciplines: ["music production", "sound design"],
    creativeStyles: ["atmospheric", "minimalist", "tactile"],
    offeredCapabilities: ["music production", "film scoring", "sound design", "analog synthesis"],
    desiredCapabilities: ["cinematography", "filmmaking", "animation"],
    desiredProjectFormats: ["short films", "music videos", "visual essays"],
    collaborationIntentText: "Looking to score independent short films and collaborate on moody music videos.",
  });

  engine.creators.upsertCreator({
    creatorId: "lena_frames",
    username: "lena.anim",
    displayName: "Lena Kovacs",
    bio: "Experimental frame-by-frame animator blending charcoal ink drawings, rotoscoping, and tactile 16mm textures.",
    location: "Los Angeles, CA",
    creativeDisciplines: ["animation", "illustration"],
    creativeStyles: ["experimental", "tactile", "monochrome"],
    offeredCapabilities: ["animation", "experimental animation", "rotoscoping", "storyboarding"],
    desiredCapabilities: ["sound design", "music production", "filmmaking"],
    desiredProjectFormats: ["short films", "music videos", "anthologies"],
    collaborationIntentText: "Seeking sound designers and filmmakers for hybrid live-action and hand-drawn animation shorts.",
  });

  engine.creators.upsertCreator({
    creatorId: "nadia_photo",
    username: "nadia.silver",
    displayName: "Nadia Okafor",
    bio: "Medium-format monochrome photographer capturing architectural portraits and editorial lookbooks.",
    location: "New York, NY",
    creativeDisciplines: ["photography"],
    creativeStyles: ["monochrome", "editorial", "architectural", "minimalist"],
    offeredCapabilities: ["photography", "portrait photography", "darkroom printing", "creative direction"],
    desiredCapabilities: ["fashion design", "styling", "graphic design"],
    desiredProjectFormats: ["fashion campaigns", "photo books", "editorial shoots"],
    collaborationIntentText: "Looking for fashion designers and stylists for black-and-white editorial campaigns.",
  });

  engine.creators.upsertCreator({
    creatorId: "clara_atelier",
    username: "clara.atelier",
    displayName: "Clara Morel",
    bio: "Avant-garde fashion designer constructing sculptural monochrome garments and architectural silhouettes.",
    location: "Paris / NYC",
    creativeDisciplines: ["fashion design", "styling"],
    creativeStyles: ["architectural", "monochrome", "editorial"],
    offeredCapabilities: ["fashion design", "garment construction", "styling"],
    desiredCapabilities: ["photography", "cinematography", "motion design"],
    desiredProjectFormats: ["fashion campaigns", "fashion films", "lookbooks"],
    collaborationIntentText: "Seeking photographers and filmmakers for seasonal monochrome fashion films.",
  });

  engine.creators.upsertCreator({
    creatorId: "theo_type",
    username: "theo.grid",
    displayName: "Theo Park",
    bio: "Swiss-influenced graphic designer focused on brutalist poster systems, editorial typography, and album artwork.",
    location: "Chicago, IL",
    creativeDisciplines: ["graphic design", "typography"],
    creativeStyles: ["minimalist", "brutalist", "monochrome"],
    offeredCapabilities: ["graphic design", "typography", "visual identity", "print design"],
    desiredCapabilities: ["creative coding", "motion design", "music production"],
    desiredProjectFormats: ["album art", "interactive web", "exhibitions"],
    collaborationIntentText: "Looking for creative coders and motion designers to bring typographic systems to life.",
  });

  engine.creators.upsertCreator({
    creatorId: "eli_code",
    username: "eli.shaders",
    displayName: "Eli Navarro",
    bio: "Creative coder building real-time GLSL shaders, TouchDesigner audio-reactive stage visuals, and generative installations.",
    location: "San Francisco, CA",
    creativeDisciplines: ["creative coding", "motion design"],
    creativeStyles: ["experimental", "kinetic", "minimalist"],
    offeredCapabilities: ["creative coding", "glsl shaders", "touchdesigner", "interactive visuals"],
    desiredCapabilities: ["music production", "graphic design", "filmmaking"],
    desiredProjectFormats: ["live visuals", "installations", "music videos"],
    collaborationIntentText: "Seeking electronic musicians and graphic designers for audio-reactive live visuals.",
  });

  engine.creators.upsertCreator({
    creatorId: "devon_sound",
    username: "devon.foley",
    displayName: "Devon Sterling",
    bio: "Sound designer and field recordist crafting tactile foley, spatial mixes, and percussive cinema textures.",
    location: "Brooklyn, NY",
    creativeDisciplines: ["sound design", "music production"],
    creativeStyles: ["tactile", "atmospheric", "experimental"],
    offeredCapabilities: ["sound design", "foley", "spatial audio", "mixing"],
    desiredCapabilities: ["filmmaking", "animation", "motion design"],
    desiredProjectFormats: ["short films", "experimental animation", "installations"],
    collaborationIntentText: "Looking for filmmakers and animators who treat sound as half the visual frame.",
  });

  // 4. Intentionally Excluded Creators (for strict eligibility enforcement testing & demo)
  engine.creators.upsertCreator({
    creatorId: "stranger_vfx",
    username: "stranger.mograph",
    displayName: "Rory Unconnected",
    bio: "Motion designer and VFX artist specializing in minimalist 35mm film title sequences.",
    location: "Austin, TX",
    creativeDisciplines: ["motion design"],
    creativeStyles: ["minimalist", "monochrome"],
    offeredCapabilities: ["motion design", "title sequences"],
    desiredCapabilities: ["cinematography", "filmmaking"],
    desiredProjectFormats: ["short films"],
    collaborationIntentText: "Looking for cinematographers for short films.",
  });

  engine.creators.upsertCreator({
    creatorId: "youth_animator",
    username: "sam.sketches",
    displayName: "Sam Ellis",
    bio: "Student animator learning 2D frame-by-frame animation and storytelling.",
    location: "Boston, MA",
    ageCohort: "minor",
    communityTier: "moderated_youth",
    creativeDisciplines: ["animation"],
    creativeStyles: ["tactile"],
    offeredCapabilities: ["animation"],
    desiredCapabilities: ["sound design", "filmmaking"],
    desiredProjectFormats: ["short films"],
    collaborationIntentText: "Looking to collaborate on student animation projects.",
  });

  // 5. Confirmed Acquaintance Graph (strictly 1st-degree edges)
  // Maya's confirmed acquaintances
  engine.socialGraph.addConfirmedAcquaintance("maya_chen", "jamie_lin", "Met on 2025 Brooklyn short film set", 0.94);
  engine.socialGraph.addConfirmedAcquaintance("maya_chen", "taylor_brooks", "Collaborated on gallery screening", 0.88);
  engine.socialGraph.addConfirmedAcquaintance("maya_chen", "alex_rivera", "Studio neighbor in Williamsburg", 0.90);

  // Jamie's confirmed acquaintances -> 2nd-degree to Maya
  engine.socialGraph.addConfirmedAcquaintance("jamie_lin", "kai_motion", "Worked together on festival opener", 0.95);
  engine.socialGraph.addConfirmedAcquaintance("jamie_lin", "sora_vfx", "Met at motion design symposium", 0.86);
  engine.socialGraph.addConfirmedAcquaintance("jamie_lin", "devon_sound", "Co-produced indie documentary", 0.91);

  // Taylor's confirmed acquaintances -> 2nd-degree to Maya
  engine.socialGraph.addConfirmedAcquaintance("taylor_brooks", "lena_frames", "Exhibited animation series together", 0.90);
  engine.socialGraph.addConfirmedAcquaintance("taylor_brooks", "nadia_photo", "Editorial print collaborators", 0.87);
  engine.socialGraph.addConfirmedAcquaintance("taylor_brooks", "eli_code", "Built interactive installation", 0.85);
  engine.socialGraph.addConfirmedAcquaintance("taylor_brooks", "youth_animator", "Youth mentorship workshop", 0.80);

  // Alex's confirmed acquaintances -> 2nd-degree to Maya
  engine.socialGraph.addConfirmedAcquaintance("alex_rivera", "marcus_beats", "Recorded analog synth LP together", 0.93);
  engine.socialGraph.addConfirmedAcquaintance("alex_rivera", "clara_atelier", "Soundtrack for runway presentation", 0.84);
  engine.socialGraph.addConfirmedAcquaintance("alex_rivera", "theo_type", "Designed vinyl sleeve typography", 0.89);

  // Note: `stranger_vfx` intentionally has NO confirmed connection to any of Maya's acquaintances.

  // 6. Normalized Video Posts across TikTok and Instagram (demonstrating platform asymmetry & metadata fallback)
  // Maya's own posts (so Kai can discover & reciprocate Maya in Step 9-11 of the demo!)
  engine.contentIndex.indexExternalPost(
    "tiktok",
    "maya_chen",
    {
      id: "7410001001",
      title: "35mm Nocturne — Brutalist Subway Study",
      video_description: "Shot on anamorphic 35mm in downtown Manhattan at 3am. Looking for a motion designer to craft the opening title sequence. #cinematography #35mm #filmmaking #minimalist #architecture",
      create_time: unixDaysAgo(4),
      duration: 34,
      width: 1080,
      height: 1920,
      creative_tags: ["cinematography", "filmmaking", "35mm", "architectural", "minimalist"],
      share_url: "https://www.tiktok.com/@maya.cinema/video/7410001001",
      embed_link: "https://www.tiktok.com/player/v1/7410001001",
      cover_image_url: "demo://thumb/maya_35mm",
      visual_analysis_authorized: true,
    },
    "monochrome architectural subway wide chiaroscuro grain"
  );

  // Kai Sato (Motion Designer — TikTok + Instagram posts)
  engine.contentIndex.indexExternalPost(
    "tiktok",
    "kai_motion",
    {
      id: "7410002001",
      title: "Kinetic Typography Title Sequence Study",
      video_description: "Monochrome Swiss kinetic typography and architectural grid transitions designed for an independent short film opener. #motiondesign #kinetictypography #titlesequence #minimalist #vfx",
      create_time: unixDaysAgo(2),
      duration: 28,
      width: 1080,
      height: 1920,
      creative_tags: ["motion design", "motion graphics", "title sequences", "kinetic typography", "minimalist"],
      share_url: "https://www.tiktok.com/@kai.mograph/video/7410002001",
      embed_link: "https://www.tiktok.com/player/v1/7410002001",
      cover_image_url: "demo://thumb/kai_kinetic",
      visual_analysis_authorized: true,
    },
    "monochrome minimal abstract typography geometry high contrast"
  );

  engine.contentIndex.indexExternalPost(
    "instagram",
    "kai_motion",
    {
      id: "C9kaiCoffee02",
      caption: "another one lol #fyp #viral",
      timestamp: daysAgo(12),
      // Intentionally omits duration/width/height (Instagram asymmetry) and has weak caption (metadata fallback)
      creative_tags: [],
      permalink: "https://www.instagram.com/reel/C9kaiCoffee02/",
    }
  );

  // Sora Lindqvist (3D Motion Design & VFX — Instagram Reel without duration)
  engine.contentIndex.indexExternalPost(
    "instagram",
    "sora_vfx",
    {
      id: "C9soraHoudini01",
      caption: "Procedural Houdini smoke and stark monochrome particle simulations for an atmospheric short film VFX sequence. #motiondesign #houdini #vfx #atmospheric #shortfilm",
      timestamp: daysAgo(5),
      creative_tags: ["motion design", "3d visual effects", "houdini", "atmospheric"],
      permalink: "https://www.instagram.com/reel/C9soraHoudini01/",
    }
  );

  // Marcus Vance (Music Producer & Composer — TikTok)
  engine.contentIndex.indexExternalPost(
    "tiktok",
    "marcus_beats",
    {
      id: "7410003001",
      title: "Analog Prophet-6 Short Film Score Sketch",
      video_description: "Building a sparse nocturnal film score on analog synth and tape delay. Looking for indie cinematographers and directors. #musicproduction #filmscore #analogsynth #atmospheric #shortfilm",
      create_time: unixDaysAgo(3),
      duration: 42,
      width: 1080,
      height: 1920,
      creative_tags: ["music production", "film scoring", "sound design", "atmospheric"],
      share_url: "https://www.tiktok.com/@marcus.score/video/7410003001",
      embed_link: "https://www.tiktok.com/player/v1/7410003001",
    }
  );

  // Lena Kovacs (Experimental Animator — Instagram)
  engine.contentIndex.indexExternalPost(
    "instagram",
    "lena_frames",
    {
      id: "C9lenaInk01",
      caption: "240 hand-drawn charcoal frames rotoscoped onto 16mm film grain. Exploring experimental animation for music videos and short films. #animation #experimental #rotoscope #16mm #monochrome",
      timestamp: daysAgo(6),
      creative_tags: ["animation", "experimental animation", "tactile", "monochrome"],
      permalink: "https://www.instagram.com/reel/C9lenaInk01/",
    }
  );

  // Nadia Okafor (Editorial Photographer — Instagram)
  engine.contentIndex.indexExternalPost(
    "instagram",
    "nadia_photo",
    {
      id: "C9nadiaSilver01",
      caption: "Silver gelatin darkroom prints from our brutalist architectural portrait series. Shot on Hasselblad medium format. #photography #monochrome #editorial #architecture #mediumformat",
      timestamp: daysAgo(8),
      creative_tags: ["photography", "monochrome", "editorial", "architectural"],
      permalink: "https://www.instagram.com/reel/C9nadiaSilver01/",
    }
  );

  // Clara Morel (Fashion Designer — TikTok)
  engine.contentIndex.indexExternalPost(
    "tiktok",
    "clara_atelier",
    {
      id: "7410004001",
      title: "Monochrome Architectural Coat Draping Process",
      video_description: "Sculptural wool draping in the studio for our winter fashion film campaign. Seeking cinematographers and photographers. #fashiondesign #editorial #monochrome #architecture #fashionfilm",
      create_time: unixDaysAgo(7),
      duration: 31,
      width: 1080,
      height: 1920,
      creative_tags: ["fashion design", "garment construction", "architectural", "editorial"],
      share_url: "https://www.tiktok.com/@clara.atelier/video/7410004001",
      embed_link: "https://www.tiktok.com/player/v1/7410004001",
    }
  );

  // Theo Park (Graphic Designer — Instagram)
  engine.contentIndex.indexExternalPost(
    "instagram",
    "theo_type",
    {
      id: "C9theoGrid01",
      caption: "Swiss modular grid poster system and bespoke display typography printed on archival cotton stock. #graphicdesign #typography #brutalist #minimalist #print",
      timestamp: daysAgo(9),
      creative_tags: ["graphic design", "typography", "minimalist", "brutalist"],
      permalink: "https://www.instagram.com/reel/C9theoGrid01/",
    }
  );

  // Eli Navarro (Creative Coder — TikTok)
  engine.contentIndex.indexExternalPost(
    "tiktok",
    "eli_code",
    {
      id: "7410005001",
      title: "Audio-Reactive GLSL Shader Study",
      video_description: "Real-time TouchDesigner and GLSL particle contour fields responding to live modular synth frequencies. #creativecoding #glsl #touchdesigner #generative #motiondesign",
      create_time: unixDaysAgo(1),
      duration: 24,
      width: 1080,
      height: 1920,
      creative_tags: ["creative coding", "glsl shaders", "touchdesigner", "motion design"],
      share_url: "https://www.tiktok.com/@eli.shaders/video/7410005001",
      embed_link: "https://www.tiktok.com/player/v1/7410005001",
    }
  );

  // Devon Sterling (Sound Designer — TikTok with weak caption to show graceful fallback)
  engine.contentIndex.indexExternalPost(
    "tiktok",
    "devon_sound",
    {
      id: "7410006001",
      title: "Studio late night",
      video_description: "Recording metallic rain foley and spatial sub-bass textures for a nocturnal short film mix. #sounddesign #foley #cinematic #shortfilm",
      create_time: unixDaysAgo(4),
      duration: 29,
      width: 1080,
      height: 1920,
      creative_tags: ["sound design", "foley", "spatial audio"],
      share_url: "https://www.tiktok.com/@devon.foley/video/7410006001",
      embed_link: "https://www.tiktok.com/player/v1/7410006001",
    }
  );

  // Excluded creators' posts
  engine.contentIndex.indexExternalPost("tiktok", "stranger_vfx", {
    id: "7410009001",
    title: "Minimalist Title Sequence",
    video_description: "Motion design title sequence for 35mm cinema. #motiondesign #titlesequence",
    create_time: unixDaysAgo(1),
    duration: 20,
    creative_tags: ["motion design", "title sequences"],
  });

  engine.contentIndex.indexExternalPost("tiktok", "youth_animator", {
    id: "7410009002",
    title: "2D Walk Cycle Practice",
    video_description: "Hand drawn animation study #animation",
    create_time: unixDaysAgo(2),
    duration: 15,
    creative_tags: ["animation"],
  });
}
