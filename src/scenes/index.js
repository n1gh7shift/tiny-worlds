// The scene registry. Each entry: { create, title }. The host builds the menu's scene
// picker from the [data-scene] buttons in index.html, which must match these keys.
import { create as beach } from './beach.js';
import { create as winter } from './winter.js';
import { create as space } from './space.js';
import { create as forest } from './forest.js';
import { create as city } from './city.js';
import { create as reef } from './reef.js';
import { create as rainbow } from './rainbow.js';
import { create as galaxy } from './galaxy.js';
import { create as candy } from './candy.js';
import { create as northpole } from './northpole.js';
import { create as park } from './park.js';
import { create as jungle } from './jungle.js';
import { create as savannah } from './savannah.js';
import { create as dino } from './dino.js';
import { create as toys } from './toys.js';
import { create as construction } from './construction.js';
import { create as pirate } from './pirate.js';
import { create as farm } from './farm.js';
import { create as haunted } from './haunted.js';
import { create as castle } from './castle.js';
import { create as bugs } from './bugs.js';
import { create as airport } from './airport.js';
import { create as trucks } from './trucks.js';
import { create as lab } from './lab.js';

export const SCENES = {
  beach: { create: beach, title: 'Beach' },
  winter: { create: winter, title: 'Winter' },
  space: { create: space, title: 'Space' },
  forest: { create: forest, title: 'Forest' },
  city: { create: city, title: 'City' },
  reef: { create: reef, title: 'Reef' },
  rainbow: { create: rainbow, title: 'Rainbow' },
  galaxy: { create: galaxy, title: 'Galaxy' },
  candy: { create: candy, title: 'Candy' },
  northpole: { create: northpole, title: 'North Pole' },
  park: { create: park, title: 'Theme Park' },
  jungle: { create: jungle, title: 'Jungle' },
  savannah: { create: savannah, title: 'Savannah' },
  dino: { create: dino, title: 'Dinosaurs' },
  toys: { create: toys, title: 'Toy Room' },
  construction: { create: construction, title: 'Construction' },
  pirate: { create: pirate, title: 'Pirates' },
  farm: { create: farm, title: 'Farm' },
  haunted: { create: haunted, title: 'Haunted Hill' },
  castle: { create: castle, title: 'Castle' },
  bugs: { create: bugs, title: 'Bug Garden' },
  airport: { create: airport, title: 'Airport' },
  trucks: { create: trucks, title: 'Monster Trucks' },
  lab: { create: lab, title: 'Science Lab' },
};
export const DEFAULT_SCENE = 'beach';
