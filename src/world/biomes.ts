export type Surface = 'asphalt' | 'dirt' | 'grass' | 'sand' | 'ice' | 'mud' | 'snow' | 'rock';

export interface SurfaceProps {
  grip: number;      // lateral/longitudinal friction multiplier
  drag: number;      // rolling resistance (m/s^2 per m/s)
  bump: number;      // visual/suspension noise amplitude
  dust: number[] | null; // particle colour (rgb 0..1) or null
}

export const SURFACES: Record<Surface, SurfaceProps> = {
  asphalt: { grip: 1.0, drag: 0.012, bump: 0.0, dust: null },
  dirt: { grip: 0.8, drag: 0.03, bump: 0.02, dust: [0.72, 0.58, 0.42] },
  grass: { grip: 0.66, drag: 0.06, bump: 0.03, dust: [0.45, 0.62, 0.3] },
  sand: { grip: 0.62, drag: 0.22, bump: 0.02, dust: [0.92, 0.8, 0.58] },
  ice: { grip: 0.18, drag: 0.004, bump: 0.0, dust: [0.9, 0.95, 1] },
  mud: { grip: 0.45, drag: 0.3, bump: 0.04, dust: [0.36, 0.26, 0.17] },
  snow: { grip: 0.5, drag: 0.1, bump: 0.02, dust: [1, 1, 1] },
  rock: { grip: 0.85, drag: 0.04, bump: 0.05, dust: [0.6, 0.6, 0.6] },
};

export type BiomeId = 'green' | 'forest' | 'desert' | 'snow' | 'coast' | 'highland';

export interface Biome {
  id: BiomeId;
  name: string;
  waterLevel: number;
  hill: number;          // amplitude of play-area hills
  mountain: number;      // height of the outer mountain ring
  grassLow: number; grassHigh: number; rock: number; peak: number; shore: number; dirt: number;
  skyTop: number; skyHorizon: number; fog: number; sun: number; ambientSky: number; ambientGround: number;
  water: number; waterDeep: number;
  treeDensity: number;
  treeKinds: ('pine' | 'round' | 'cactus' | 'snowpine' | 'palm' | 'birch')[];
  treeColors: number[];
  roadSurface: Surface;
  offroad: Surface;
  patch: Surface | null;  // special surface patches placed on the road
  peakSurface: Surface;
  rockiness: number;
  coast: boolean;
}

export const BIOMES: Record<BiomeId, Biome> = {
  green: {
    id: 'green', name: 'Green Valleys', waterLevel: -6, hill: 46, mountain: 340,
    grassLow: 0x7dc24b, grassHigh: 0x5fa83c, rock: 0x9c9284, peak: 0xf4f6fa, shore: 0xe2d3a0, dirt: 0xc49a6c,
    skyTop: 0x5fa8e8, skyHorizon: 0xcfe6f2, fog: 0xc6e0ee, sun: 0xfff1d6, ambientSky: 0xbfe0ff, ambientGround: 0x6b8a3a,
    water: 0x3fb3d6, waterDeep: 0x1d6f9a,
    treeDensity: 1.0, treeKinds: ['round', 'pine', 'birch'], treeColors: [0x4f9a3a, 0x3d8a35, 0x6bb045, 0x2f7a3a],
    roadSurface: 'asphalt', offroad: 'grass', patch: 'mud', peakSurface: 'rock', rockiness: 0.6, coast: false,
  },
  forest: {
    id: 'forest', name: 'Deep Forest', waterLevel: -4, hill: 40, mountain: 300,
    grassLow: 0x5e9c3c, grassHigh: 0x467f30, rock: 0x7e786e, peak: 0xe8ece8, shore: 0xb9a97a, dirt: 0xa77c52,
    skyTop: 0x6aa6d6, skyHorizon: 0xd8e8e0, fog: 0xb9d4cc, sun: 0xffe8c4, ambientSky: 0xc8e4d8, ambientGround: 0x4a6a2a,
    water: 0x3a9fb8, waterDeep: 0x1a5f78,
    treeDensity: 2.6, treeKinds: ['pine', 'pine', 'round'], treeColors: [0x2f6e30, 0x3b7f36, 0x24602c, 0x4f8f3a],
    roadSurface: 'dirt', offroad: 'grass', patch: 'mud', peakSurface: 'rock', rockiness: 0.5, coast: false,
  },
  desert: {
    id: 'desert', name: 'Red Canyon', waterLevel: -14, hill: 52, mountain: 300,
    grassLow: 0xe7b878, grassHigh: 0xd99a5c, rock: 0xc0623e, peak: 0xa94c32, shore: 0xf0d49a, dirt: 0xd6a066,
    skyTop: 0x4f9fe6, skyHorizon: 0xf6dcb4, fog: 0xf1d6b0, sun: 0xfff0d0, ambientSky: 0xffe6c4, ambientGround: 0xb07040,
    water: 0x46b8c8, waterDeep: 0x1f7f90,
    treeDensity: 0.25, treeKinds: ['cactus', 'cactus', 'round'], treeColors: [0x6f9a3e, 0x5c8a38, 0x8aa048],
    roadSurface: 'asphalt', offroad: 'sand', patch: 'sand', peakSurface: 'rock', rockiness: 1.4, coast: false,
  },
  snow: {
    id: 'snow', name: 'Frost Peaks', waterLevel: -5, hill: 50, mountain: 420,
    grassLow: 0xeef3f8, grassHigh: 0xdfe8f2, rock: 0x7f8794, peak: 0xffffff, shore: 0xcfdbe6, dirt: 0xb8c4d0,
    skyTop: 0x6a9fd8, skyHorizon: 0xe4eef8, fog: 0xdce8f4, sun: 0xfff6ea, ambientSky: 0xe0ecff, ambientGround: 0x8a98aa,
    water: 0x7cc8e6, waterDeep: 0x3c88b0,
    treeDensity: 1.2, treeKinds: ['snowpine', 'snowpine', 'pine'], treeColors: [0x2e5e48, 0x3a6e52, 0x24503e],
    roadSurface: 'asphalt', offroad: 'snow', patch: 'ice', peakSurface: 'snow', rockiness: 0.8, coast: false,
  },
  coast: {
    id: 'coast', name: 'Sunny Coast', waterLevel: 2, hill: 40, mountain: 260,
    grassLow: 0x8ccc52, grassHigh: 0x6db446, rock: 0xb0a490, peak: 0xf0f2f4, shore: 0xf2e0a8, dirt: 0xd0a878,
    skyTop: 0x4aa6ee, skyHorizon: 0xd6eef8, fog: 0xcde8f4, sun: 0xfff2d8, ambientSky: 0xc6e8ff, ambientGround: 0x7a9a44,
    water: 0x2ec0d8, waterDeep: 0x13789e,
    treeDensity: 0.7, treeKinds: ['palm', 'round', 'palm'], treeColors: [0x5aa83e, 0x4a9a38, 0x6ab84a],
    roadSurface: 'asphalt', offroad: 'grass', patch: 'sand', peakSurface: 'rock', rockiness: 0.7, coast: true,
  },
  highland: {
    id: 'highland', name: 'Rocky Highlands', waterLevel: -8, hill: 64, mountain: 380,
    grassLow: 0x9ab85a, grassHigh: 0x7f9a4c, rock: 0x8a8478, peak: 0xeef0f2, shore: 0xc8bc90, dirt: 0xb08a62,
    skyTop: 0x6a9ccc, skyHorizon: 0xdce4e8, fog: 0xccd8de, sun: 0xfff0dc, ambientSky: 0xd0e0f0, ambientGround: 0x6a7a44,
    water: 0x4aa0c0, waterDeep: 0x23607e,
    treeDensity: 0.45, treeKinds: ['pine', 'round'], treeColors: [0x4a7a3a, 0x5a8a40, 0x3a6a34],
    roadSurface: 'dirt', offroad: 'grass', patch: 'mud', peakSurface: 'rock', rockiness: 2.0, coast: false,
  },
};

export const BIOME_ORDER: BiomeId[] = ['green', 'forest', 'desert', 'snow', 'coast', 'highland'];
