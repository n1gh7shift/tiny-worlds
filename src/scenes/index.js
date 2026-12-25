// The scene registry. Each entry: { create, title }. The host builds the menu's scene
// picker from the [data-scene] buttons in index.html, which must match these keys.
import { create as beach } from './beach.js';
import { create as winter } from './winter.js';
import { create as space } from './space.js';
import { create as forest } from './forest.js';
import { create as city } from './city.js';
import { create as reef } from './reef.js';

export const SCENES = {
  beach: { create: beach, title: 'Beach' },
  winter: { create: winter, title: 'Winter' },
  space: { create: space, title: 'Space' },
  forest: { create: forest, title: 'Forest' },
  city: { create: city, title: 'City' },
  reef: { create: reef, title: 'Reef' },
};
export const DEFAULT_SCENE = 'beach';
