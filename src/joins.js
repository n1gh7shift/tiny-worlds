// Every button and action, and the digital join it pulses. Keep in step with processor/Beach3D.cs.
export const JOINS = {
  // global buttons
  'btn:day': 1, 'btn:sunset': 2, 'btn:night': 3, 'btn:spin': 4, 'btn:shadows': 5, 'btn:reset': 6, 'btn:sound': 7, 'btn:mute': 8, 'btn:info': 9, 'menu:open': 10,
  'ball:tap': 11, 'ball:swipe': 12,
  // beach props
  boat: 21, towel: 22, castle: 23, umbrella: 24, sun: 25, sea: 26, sand: 27, plane: 28,
  palm0: 31, palm1: 32, palm2: 33, palm3: 34,
  rock0: 41, rock1: 42, rock2: 43, rock3: 44, rock4: 45, rock5: 46, rock6: 47,
  cloud0: 51, cloud1: 52, cloud2: 53, cloud3: 54, cloud4: 55, cloud5: 56, cloud6: 57, cloud7: 58, cloud8: 59,
  // scene switches
  'scene:beach': 61, 'scene:winter': 62, 'scene:space': 63, 'scene:forest': 64, 'scene:city': 65, 'scene:reef': 66,
  // shared props across the new scenes
  tree0: 100, tree1: 101, tree2: 102, tree3: 103, tree4: 104, pine0: 105, pine1: 106,
  // winter
  snowman: 107, cabin: 108, lake: 109, snowball: 110, fence: 111, icicle: 112, snow: 113,
  // space
  rocket: 114, habitat: 115, rover: 116, dish: 117, solar: 118, flag: 119, astronaut: 120, earth: 121, alien0: 122, alien1: 123, regolith: 124,
  // forest
  campfire: 125, pond: 126, mushrooms0: 127, mushrooms1: 128, deer: 129, bush0: 130, bush1: 131, log: 132, ground: 133, rock: 134,
  // city
  ferris: 135, fountain: 136,
  bldg0: 137, bldg1: 138, bldg2: 139, bldg3: 140, bldg4: 141, bldg5: 142, bldg6: 143, bldg7: 144,
  car0: 145, car1: 146, car2: 147, car3: 148,
  lamp: 149, light0: 150, light1: 151, neon0: 152, neon1: 153, cart: 154, street: 155,
  // reef
  chest: 156, octopus: 157, clam: 158, anemone0: 159, anemone1: 160, anemone2: 161, turtle: 162, starfish: 163, eel: 164, amphora: 165, fish: 166, current: 167,
};
export const VOLUME_JOIN = 1; // analog, 0-100, sent when the slider is let go

const held = {};
// Tell the processor something was pressed: a short pulse on its join.
export function press(name) {
  const lib = window.CrComLib, join = JOINS[name];
  if (!lib || !join) return;
  const send = (v) => lib.publishEvent('b', String(join), v);
  if (held[join]) { clearTimeout(held[join]); send(false); } // tapped again already: make it a fresh press
  send(true);
  held[join] = setTimeout(() => { held[join] = 0; send(false); }, 100);
}
export function sendVolume(v) {
  if (window.CrComLib) window.CrComLib.publishEvent('n', String(VOLUME_JOIN), v);
}
