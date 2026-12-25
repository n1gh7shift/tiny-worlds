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
  'scene:rainbow': 67, 'scene:galaxy': 68, 'scene:candy': 69, 'scene:northpole': 70,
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
  // rainbow
  kart0: 170, kart1: 171, kart2: 172, kart3: 173, kart4: 174, kart5: 175, rr_arch: 176, rr_pad0: 177, rr_pad1: 178,
  rr_pad2: 179, rr_planet0: 180, rr_planet1: 181, rr_planet2: 182, rr_star0: 183, rr_star1: 184, rr_star2: 185, rr_star3: 186, rr_star4: 187,
  rr_star5: 188, rr_comet: 189, rr_stand: 190, rr_fire: 191, rr_track: 192,
  // galaxy
  gx_planet0: 200, gx_planet1: 201, gx_planet2: 202, gx_planet3: 203, gx_planet4: 204, gx_planet5: 205, gx_star: 206, gx_blackhole: 207, gx_comet: 208,
  gx_ufo: 209, gx_pulsar: 210, gx_core: 211, gx_nebula: 212, gx_belt: 213, gx_meteor: 214,
  // candy
  cd_giant: 220, cd_pond: 221, cd_house: 222, cd_train: 223, cd_bear: 224, cd_ginger0: 225, cd_ginger1: 226, cd_cupcake: 227, cd_donut: 228,
  cd_cone: 229, cd_cloud0: 230, cd_cloud1: 231, cd_gum0: 232, cd_gum1: 233, cd_gum2: 234, cd_cane0: 235, cd_cane1: 236, cd_cane2: 237,
  cd_cane3: 238, cd_cane4: 239, cd_lolly0: 240, cd_lolly1: 241, cd_lolly2: 242, cd_lolly3: 243, cd_lolly4: 244, cd_lolly5: 245, cd_lolly6: 246,
  cd_lolly7: 247, cd_ground: 248,
  // northpole
  np_tree: 250, np_sleigh: 251, np_santa: 252, np_present0: 253, np_present1: 254, np_present2: 255, np_present3: 256, np_present4: 257, np_present5: 258,
  np_elf0: 259, np_elf1: 260, np_elf2: 261, np_rednose: 262, np_deer: 263, np_workshop: 264, np_clock: 265, np_pole: 266, np_train: 267,
  np_penguin0: 268, np_penguin1: 269, np_stable: 270, np_cottage0: 271, np_cottage1: 272, np_lamp: 273, np_snow: 274,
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
