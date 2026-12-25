// Every button and action, and the digital join it pulses. Keep in step with processor/TinyWorlds.cs.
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
  'scene:park': 71, 'scene:jungle': 72, 'scene:savannah': 73, 'scene:dino': 74, 'scene:toys': 75, 'scene:construction': 76, 'scene:pirate': 77, 'scene:farm': 78, 'scene:haunted': 79, 'scene:castle': 80, 'scene:bugs': 81, 'scene:airport': 82, 'scene:trucks': 83, 'scene:lab': 84,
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
  rr_star5: 188, rr_comet: 189, rr_stand: 190, rr_fire: 191, rr_track: 192, kart6: 193, kart7: 194, kart8: 195, kart9: 196,
  rr_prism: 197, rr_critters: 198, rr_loop: 199,
  // galaxy
  gx_mercury: 200, gx_venus: 201, gx_earth: 202, gx_mars: 203, gx_jupiter: 204, gx_saturn: 205, gx_star: 206, gx_blackhole: 207, gx_comet: 208,
  gx_ufo: 209, gx_pulsar: 210, gx_core: 211, gx_nebula: 212, gx_belt: 213, gx_meteor: 214, gx_uranus: 215, gx_neptune: 216, gx_moon: 217, gx_pluto: 218,
  // candy
  cd_giant: 220, cd_pond: 221, cd_house: 222, cd_train: 223, cd_bear: 224, cd_ginger0: 225, cd_ginger1: 226, cd_cupcake: 227, cd_donut: 228,
  cd_cone: 229, cd_cloud0: 230, cd_cloud1: 231, cd_gum0: 232, cd_gum1: 233, cd_gum2: 234, cd_cane0: 235, cd_cane1: 236, cd_cane2: 237,
  cd_cane3: 238, cd_cane4: 239, cd_lolly0: 240, cd_lolly1: 241, cd_lolly2: 242, cd_lolly3: 243, cd_lolly4: 244, cd_lolly5: 245, cd_lolly6: 246,
  cd_lolly7: 247, cd_ground: 248,
  // northpole
  np_tree: 250, np_sleigh: 251, np_santa: 252, np_present0: 253, np_present1: 254, np_present2: 255, np_present3: 256, np_present4: 257, np_present5: 258,
  np_elf0: 259, np_elf1: 260, np_elf2: 261, np_rednose: 262, np_deer: 263, np_workshop: 264, np_clock: 265, np_pole: 266, np_train: 267,
  np_penguin0: 268, np_penguin1: 269, np_stable: 270, np_cottage0: 271, np_cottage1: 272, np_lamp: 273, np_snow: 274,
  // theme park
  pk_coaster: 280, pk_carousel: 281, pk_tower: 282, pk_ship: 283, pk_swings: 284, pk_wheel: 285, pk_teacups: 286, pk_popcorn: 287, pk_icecream: 288,
  pk_balloons: 289, pk_striker: 290, pk_arch: 291, pk_hotair: 292, pk_crowd: 293, pk_ground: 294,
  // jungle
  jg_monkey0: 300, jg_monkey1: 301, jg_monkey2: 302, jg_monkey3: 303, jg_monkey4: 304, jg_gorilla: 305, jg_elephant: 306, jg_tiger: 307, jg_sloth: 308,
  jg_snake: 309, jg_croc: 310, jg_frog: 311, jg_toucan: 312, jg_macaw0: 313, jg_macaw1: 314, jg_butterfly: 315, jg_falls: 316, jg_temple: 317,
  jg_flowers: 318, jg_tree0: 319, jg_tree1: 320, jg_bananas: 321, jg_bush: 322, jg_mushroom: 323, jg_bridge: 324, jg_river: 325, jg_ground: 326,
  // savannah
  sv_zebra0: 330, sv_zebra1: 331, sv_zebra2: 332, sv_zebra3: 333, sv_wildebeest: 334, sv_foal: 335, sv_lion: 336, sv_lioness: 337, sv_cub: 338,
  sv_elephant0: 339, sv_elephant1: 340, sv_calf: 341, sv_giraffe0: 342, sv_giraffe1: 343, sv_rhino: 344, sv_hippo0: 345, sv_hippo1: 346, sv_meerkats: 347,
  sv_cheetah: 348, sv_ostrich: 349, sv_flamingos: 350, sv_eagle: 351, sv_warthogs: 352, sv_baobab: 353, sv_acacia: 354, sv_termite: 355, sv_fire: 356,
  sv_water: 357, sv_ground: 358,
  // winter, more
  wn_skater: 360, wn_sledge: 361, wn_lift: 362, wn_fox: 363, wn_rabbit: 364, wn_owl: 365, wn_deer: 366, wn_falls: 367, wn_bridge: 368,
  wn_lantern: 369, wn_logs: 370, wn_fire: 371, wn_peak: 372, wn_aurora: 373,
  // space, more
  sp_greenhouse: 380, sp_observatory: 381, sp_lab: 382, sp_lander: 383, sp_drill: 384, sp_tanks: 385, sp_golf: 386, sp_jetpack: 387, sp_marshal: 388,
  sp_light: 389, sp_satellite: 390, sp_meteor: 391,
  // forest, more
  fr_oak: 400, fr_treehouse: 401, fr_swing: 402, fr_owl: 403, fr_tent: 404, fr_fox: 405, fr_squirrel: 406, fr_hedgehog: 407, fr_rabbit: 408,
  fr_badger: 409, fr_ducks: 410, fr_stream: 411, fr_lantern: 412, fr_leaves: 413, fr_birds: 414,
  // city, more
  ct_train: 420, ct_heli: 421, ct_blimp: 422, ct_crane: 423, ct_clock: 424, ct_ferry: 425, ct_sail: 426, ct_bridge: 427, ct_billboard: 428,
  ct_people: 429, ct_pigeons: 430, ct_water: 431,
  // dino
  dn_longneck0: 440, dn_longneck1: 441, dn_longcalf: 442, dn_rex: 443, dn_horns0: 444, dn_horns1: 445, dn_plates: 446, dn_mother: 447, dn_nest: 448,
  dn_babies: 449, dn_runners: 450, dn_flyer: 451, dn_volcano: 452, dn_geyser: 453, dn_tar: 454, dn_falls: 455, dn_island: 456, dn_tree: 457, dn_fern: 458,
  dn_mushroom: 459, dn_dragonfly: 460, dn_lake: 461, dn_ground: 462, dn_sky: 463,
  // toys
  ty_train: 470, ty_blocks: 471, ty_robots: 472, ty_top: 473, ty_jack: 474, ty_marble: 475, ty_cars: 476, ty_plane: 477, ty_balls: 478, ty_bar0: 479,
  ty_bar1: 480, ty_bar2: 481, ty_bar3: 482, ty_bar4: 483, ty_bar5: 484, ty_bar6: 485, ty_bar7: 486, ty_crayons: 487, ty_house: 488, ty_tea: 489,
  ty_cat: 490, ty_lamp: 491, ty_nightlight: 492, ty_projector: 493, ty_chest: 494, ty_shelf: 495, ty_bed: 496, ty_parade: 497, ty_rug: 498,
  // construction
  cs_building: 500, cs_excavator: 501, cs_truck: 502, cs_dozer: 503, cs_mole: 504, cs_mixer: 505, cs_roller: 506, cs_forklift: 507, cs_crane: 508,
  cs_piano: 509, cs_wrecker: 510, cs_wall: 511, cs_hut: 512, cs_loo: 513, cs_tea: 514, cs_worker: 515, cs_dog: 516, cs_cones: 517, cs_barrier: 518,
  cs_pipes: 519, cs_sign: 520, cs_floodlight: 521, cs_puddle: 522, cs_ground: 523,
  // pirate
  pi_ship0: 530, pi_ship1: 531, pi_sails0: 532, pi_sails1: 533, pi_captain0: 534, pi_captain1: 535, pi_lookout: 536, pi_swinger: 537, pi_swabber: 538,
  pi_pulley: 539, pi_kraken: 540, pi_treasure: 541, pi_parrot: 542, pi_tavern: 543, pi_cave: 544, pi_rowboat: 545, pi_sharks: 546, pi_bottle: 547,
  pi_barrel: 548, pi_palm: 549, pi_crab: 550, pi_gull: 551, pi_ghosts: 552, pi_sea: 553, pi_cliff: 554, pi_sky: 555,
  // farm
  fm_cow: 560, fm_pig: 561, fm_horse: 562, fm_sheep: 563, fm_dog: 564, fm_goat: 565, fm_hen: 566, fm_rooster: 567, fm_duck: 568, fm_cat: 569,
  fm_fox: 570, fm_owl: 571, fm_people: 572, fm_scarecrow: 573, fm_tractor: 574, fm_field: 575, fm_barn: 576, fm_house: 577, fm_silo: 578,
  fm_windmill: 579, fm_pumpkin: 580, fm_veg: 581, fm_tree: 582, fm_pond: 583, fm_ground: 584, fm_sky: 585,
  // haunted
  hh_clock: 590, hh_house: 591, hh_door: 592, hh_window: 593, hh_organ: 594, hh_band: 595, hh_pumpkins: 596, hh_cauldron: 597, hh_witch: 598,
  hh_armour: 599, hh_cat: 600, hh_spider: 601, hh_bats: 602, hh_gate: 603, hh_grave: 604, hh_maze: 605, hh_coach: 606, hh_flora: 607, hh_pip: 608,
  hh_shady: 609, hh_gramps: 610, hh_lantern: 611, hh_tree: 612, hh_ground: 613,
  // castle
  ca_dragon: 620, ca_pip: 621, ca_trumpets: 622, ca_royals: 623, ca_knights: 624, ca_catapult: 625, ca_archers: 626, ca_wizard: 627, ca_jester: 628,
  ca_smith: 629, ca_sword: 630, ca_gate: 631, ca_moat: 632, ca_cook: 633, ca_beacon: 634, ca_house: 635, ca_market: 636, ca_well: 637, ca_animals: 638,
  ca_guard: 639, ca_tower: 640, ca_flag: 641, ca_crowd: 642, ca_tree: 643, ca_ground: 644, ca_sky: 645,
  // bugs
  bg_ants: 650, bg_nest: 651, bg_caterpillar: 652, bg_beetle: 653, bg_snail: 654, bg_ladybird: 655, bg_spider: 656, bg_band: 657, bg_town: 658,
  bg_skaters: 659, bg_hive: 660, bg_dragonfly: 661, bg_hedgehog: 662, bg_worm: 663, bg_rain: 664, bg_race: 665, bg_tap: 666, bg_flower: 667,
  bg_puddle: 668, bg_picnic: 669, bg_toadstool: 670, bg_strawberry: 671, bg_lamp: 672, bg_fireflies: 673, bg_can: 674,
  // airport
  ap_plane0: 680, ap_plane1: 681, ap_plane2: 682, ap_plane3: 683, ap_tower: 684, ap_terminal: 685, ap_board: 686, ap_train: 687, ap_belt: 688,
  ap_tanker: 689, ap_stairs: 690, ap_marshal: 691, ap_tug: 692, ap_fire: 693, ap_heli: 694, ap_biplane: 695, ap_balloon: 696, ap_hangar: 697,
  ap_sock: 698, ap_sheep: 699, ap_dog: 700, ap_spotters: 701, ap_cloud: 702, ap_cars: 703, ap_runway: 704, ap_grass: 705,
  // trucks
  mt_teapot: 710, mt_sofa: 711, mt_cactus: 712, mt_walrus: 713, mt_bathtub: 714, mt_ring: 715, mt_cars: 716, mt_jelly: 717, mt_mud: 718, mt_judges: 719,
  mt_screen: 720, mt_box: 721, mt_clowns: 722, mt_mascot: 723, mt_mole: 724, mt_hotdog: 725, mt_dog: 726, mt_tow: 727, mt_pit: 728, mt_tubes: 729,
  mt_crowd: 730, mt_tyres: 731, mt_lights: 732, mt_hay: 733, mt_dirt: 734, mt_sky: 735,
  // lab
  sl_red: 740, sl_orange: 741, sl_yellow: 742, sl_green: 743, sl_blue: 744, sl_purple: 745, sl_vessel: 746, sl_chart: 747, sl_prof: 748, sl_robot: 749,
  sl_plant: 750, sl_chute: 751, sl_nobody: 752, sl_tank: 753, sl_tortoise: 754, sl_gherkins: 755, sl_muddler: 756, sl_tickler: 757, sl_scope: 758,
  sl_tubes: 759, sl_button: 760, sl_portrait: 761, sl_cuckoo: 762, sl_rug: 763, sl_window: 764, sl_floor: 765,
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
