import type { GeneratedArtwork, ImageEngineMode, StdStyleSubMode } from '../types/studio';

export const QUALITY_MODIFIERS = [
  'ultra-detailed',
  'razor sharp focus',
  '8k resolution',
  'cinematic lighting',
  'rich textures',
  'high contrast',
  'masterpiece',
] as const;

export const ANIME_QUALITY_MODIFIERS = [
  'crisp 2D lineart',
  'cel shading',
  'luminous anime coloring',
  'sharp anime eyes',
  'masterpiece',
] as const;

export const ANTI_BLUR_NEGATIVE_PROMPT =
  'blurry, lowres, semi-realistic, 3d doll, plastic skin, smooth shading, bad anatomy, deformed face';

export interface StdStyleSubModeMeta {
  id: StdStyleSubMode;
  label: string;
  trLabel: string;
  descriptor: string;
}

export const STD_STYLE_SUBMODES: readonly StdStyleSubModeMeta[] = [
  {
    id: 'general',
    label: 'General',
    trLabel: 'Genel',
    descriptor: '',
  },
  {
    id: 'typography',
    label: 'Typography',
    trLabel: 'Tipografi & Poster',
    descriptor:
      'bold swiss-grid kinetic typography poster design, crisp legible rendered lettering, high-contrast minimalist graphic layout, clean vector-sharp edges, gallery print aesthetic',
  },
  {
    id: 'landscape',
    label: 'Landscape',
    trLabel: 'Manzara & Doğa',
    descriptor:
      'sweeping wide-angle landscape photography, National Geographic 35mm lens, golden hour atmospheric volumetric lighting, dramatic cloud formations, ultra-detailed natural terrain, deep horizon depth of field',
  },
  {
    id: 'neon_lights',
    label: 'Neon Lights',
    trLabel: 'Neon & Cyberpunk',
    descriptor:
      'drenched in vibrant magenta, electric cyan, and deep violet neon lights, wet asphalt mirror reflections, atmospheric night fog, futuristic urban rain, glowing holographic signage, anamorphic lens flare',
  },
  {
    id: 'cinematic_noir',
    label: 'Cinematic Noir',
    trLabel: 'Sinematik Noir',
    descriptor:
      'moody high-contrast chiaroscuro film still, 35mm Kodak Vision3 grain, dramatic venetian-blind shadow play, deep obsidian blacks, subtle rim lighting, neo-noir thriller cinematography',
  },
  {
    id: 'dark_editorial',
    label: 'Dark Editorial',
    trLabel: 'Karanlık Moda / Stüdyo',
    descriptor:
      'high-fashion dark luxury studio editorial, matte obsidian backdrop, sculptural softbox rim light, razor-sharp fabric and skin micro-texture, Vogue Italia aesthetic',
  },
  {
    id: '3d_render',
    label: '3D Render',
    trLabel: 'Octane 3D & Glass',
    descriptor:
      'hyper-detailed Octane 3D render, dark translucent glassmorphism and brushed titanium materials, ray-traced caustics, studio subsurface scattering, Unreal Engine 5 fidelity',
  },
  {
    id: 'retro_analog',
    label: 'Retro Analog',
    trLabel: "90'lar Analog Film",
    descriptor:
      'authentic 1990s analog 35mm film photography, Contax T2 flash aesthetic, warm halation glow, subtle film grain, nostalgic candid atmosphere',
  },
] as const;

export function getStdStyleSubModeMeta(id: StdStyleSubMode): StdStyleSubModeMeta {
  return STD_STYLE_SUBMODES.find((item) => item.id === id) ?? STD_STYLE_SUBMODES[0];
}

export function getEngineDisplayLabel(engine: ImageEngineMode): string {
  switch (engine) {
    case 'standard_hf':
      return 'STD';
    case 'anime':
      return 'ANIME';
    case 'ghost':
      return 'GHOST';
  }
}

export function buildNegativePrompt(engine: ImageEngineMode): string {
  if (engine === 'anime') {
    return `${ANTI_BLUR_NEGATIVE_PROMPT}, photorealistic, realistic skin, 35mm lens, 3d render, bad hands, extra fingers, mutated hands, text, watermark, worst quality, low quality, jpeg artifacts`;
  }
  return `${ANTI_BLUR_NEGATIVE_PROMPT}, distorted, watermark, signature, jpeg artifacts, muddy lighting`;
}

export function formatActiveEngineBadge(
  artwork: Pick<GeneratedArtwork, 'source' | 'model' | 'engine'>
): string {
  const modelUpper = (artwork.model || '').trim().toUpperCase();

  switch (artwork.source) {
    case 'nvidia':
      return 'NVIDIA NIM • FLUX';
    case 'runware':
      if (modelUpper.includes('IMG2IMG')) return 'RUNWARE · IMG2IMG';
      if (modelUpper.includes('FLUX')) return 'RUNWARE · FLUX';
      return 'RUNWARE · PONY';
    case 'cloudflare':
      return 'CF · FLUX';
    case 'modelslab':
      return modelUpper.includes('IMG2IMG') ? 'MODELSLAB · IMG2IMG' : 'MODELSLAB';
    case 'fal':
      if (modelUpper.includes('KONTEXT')) return 'FAL · KONTEXT';
      if (modelUpper.includes('PONY')) return 'FAL · PONY';
      return 'FAL';
    case 'hf':
      return modelUpper.includes('ANIMAGINE') ? 'HF · ANIMAGINE' : 'HF · FLUX';
    case 'pollinations':
      return 'POLLINATIONS';
    case 'preview':
      return modelUpper || 'PREVIEW';
    default:
      return modelUpper || getEngineDisplayLabel(artwork.engine);
  }
}

const COMMON_TYPO_MAP: Record<string, string> = {
  teh: 'the',
  wiht: 'with',
  wtih: 'with',
  fom: 'from',
  fromt: 'front',
  nigth: 'night',
  nigh: 'night',
  cinamatic: 'cinematic',
  cinemtic: 'cinematic',
  cinnematic: 'cinematic',
  photorealstic: 'photorealistic',
  photorelistic: 'photorealistic',
  photorealisitc: 'photorealistic',
  lighing: 'lighting',
  ligthing: 'lighting',
  lightng: 'lighting',
  portait: 'portrait',
  potrait: 'portrait',
  portriat: 'portrait',
  landsacpe: 'landscape',
  landcape: 'landscape',
  lanscape: 'landscape',
  futurstic: 'futuristic',
  futuritic: 'futuristic',
  cyberpuk: 'cyberpunk',
  cyberpnk: 'cyberpunk',
  mountian: 'mountain',
  mounatin: 'mountain',
  moutain: 'mountain',
  beautful: 'beautiful',
  beutiful: 'beautiful',
  beatiful: 'beautiful',
  detaled: 'detailed',
  detaild: 'detailed',
  detialed: 'detailed',
  architecure: 'architecture',
  architechture: 'architecture',
  atmospehre: 'atmosphere',
  atmsphere: 'atmosphere',
  shaddow: 'shadow',
  shadw: 'shadow',
  refelction: 'reflection',
  refleciton: 'reflection',
  scuplture: 'sculpture',
  scupture: 'sculpture',
  sihlouette: 'silhouette',
  silouette: 'silhouette',
  asthetic: 'aesthetic',
  aestetic: 'aesthetic',
  forets: 'forest',
  ocena: 'ocean',
  castel: 'castle',
  drgaon: 'dragon',
  warror: 'warrior',
  citty: 'city',
  streeet: 'street',
  rainning: 'raining',
  sunst: 'sunset',
  glwoing: 'glowing',
  mistic: 'mystic',
  neonlight: 'neon light',
  waterfal: 'waterfall',
  spaceshp: 'spaceship',
  wolrd: 'world',
  colroful: 'colorful',
  darck: 'dark',
  blak: 'black',
  whiet: 'white',
  golen: 'golden',
};

function preserveWordCase(original: string, replacement: string): string {
  if (original === original.toUpperCase() && original.length > 1) {
    return replacement.toUpperCase();
  }
  if (original[0] === original[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

const ANIME_FORBIDDEN_PHOTO_PATTERNS: RegExp[] = [
  /\b(?:hyper-?realistic|photo-?realistic|photorealism|ultra-?realistic)\b/gi,
  /\b(?:\d{2,3}\s*mm\s*(?:lens|film|camera)?|dslr|kodak\s+vision\d?|contax\s+t2|medium\s+format\s+photography|film\s+grain|raw\s+photo|candid\s+photo)\b/gi,
  /\b(?:realistic\s+skin|skin\s+micro-?texture|skin\s+texture|skin\s+pores|subsurface\s+scattering|3d\s+render|3d\s+doll|octane\s+render|unreal\s+engine\s*5?|semi-?realistic)\b/gi,
];

/**
 * Removes photographic / 3D-realism descriptors when generating in ANIME mode
 * so Pony / Animagine stays crisp 2D cel-shaded anime rather than semi-realistic dolls.
 */
export function stripPhotorealisticKeywordsForAnime(prompt: string): string {
  let cleaned = prompt;
  for (const pattern of ANIME_FORBIDDEN_PHOTO_PATTERNS) {
    cleaned = cleaned.replace(pattern, '');
  }
  return cleaned
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*,\s*)+/g, ', ')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim();
}

/**
 * Cleans stray whitespace/punctuation, corrects common visual-prompt typos,
 * and appends crisp quality modifiers appropriate for the active engine.
 */
export function smartEnhanceImagePrompt(
  rawPrompt: string,
  engine?: ImageEngineMode
): string {
  const collapsed = rawPrompt
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*,\s*)+/g, ', ')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim();

  if (!collapsed) return '';

  const fixedTypos = collapsed.replace(/\b([A-Za-z]+)\b/g, (word) => {
    const replacement = COMMON_TYPO_MAP[word.toLowerCase()];
    return replacement ? preserveWordCase(word, replacement) : word;
  });

  const sanitized = engine === 'anime' ? stripPhotorealisticKeywordsForAnime(fixedTypos) : fixedTypos;
  if (!sanitized) return '';

  const lower = sanitized.toLowerCase();
  const targetModifiers = engine === 'anime' ? ANIME_QUALITY_MODIFIERS : QUALITY_MODIFIERS;
  const missingModifiers = targetModifiers.filter((mod) => !lower.includes(mod.toLowerCase()));

  if (missingModifiers.length === 0) {
    return sanitized;
  }

  const base = sanitized.replace(/[.,;:\s]+$/, '');
  return `${base}, ${missingModifiers.join(', ')}`;
}

/**
 * Injects the active STD style sub-mode art-direction descriptor (or anime Pony tags)
 * cleanly without breaking user intent.
 */
export function applyStyleAndEnginePrompt(params: {
  prompt: string;
  engine: ImageEngineMode;
  styleSubMode?: StdStyleSubMode;
  enhanceQuality?: boolean;
}): string {
  const cleaned = params.prompt.trim().replace(/[.,;:\s]+$/, '');
  if (!cleaned) return '';

  let composed = cleaned;

  if (params.engine === 'standard_hf' && params.styleSubMode && params.styleSubMode !== 'general') {
    const meta = getStdStyleSubModeMeta(params.styleSubMode);
    if (meta.descriptor) {
      composed = `${composed}, ${meta.descriptor}`;
    }
  } else if (params.engine === 'anime') {
    composed = stripPhotorealisticKeywordsForAnime(composed);
    const lower = composed.toLowerCase();
    if (!lower.includes('score_9')) {
      composed = `score_9, score_8_up, masterpiece 2D anime illustration, ${composed}, crisp 2D lineart, cel shading`;
    }
  }

  return params.enhanceQuality === false
    ? composed
    : smartEnhanceImagePrompt(composed, params.engine);
}
