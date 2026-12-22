// Every button and action, and the digital join it pulses. Keep in step with processor/Beach3D.cs.
export const JOINS = {
  'btn:day': 1, 'btn:sunset': 2, 'btn:night': 3, 'btn:spin': 4, 'btn:shadows': 5, 'btn:reset': 6, 'btn:sound': 7, 'btn:mute': 8, 'btn:info': 9, 'menu:open': 10,
  'ball:tap': 11, 'ball:swipe': 12,
  boat: 21, towel: 22, castle: 23, umbrella: 24, sun: 25, sea: 26, sand: 27, plane: 28,
  palm0: 31, palm1: 32, palm2: 33, palm3: 34,
  rock0: 41, rock1: 42, rock2: 43, rock3: 44, rock4: 45, rock5: 46, rock6: 47,
  cloud0: 51, cloud1: 52, cloud2: 53, cloud3: 54, cloud4: 55, cloud5: 56, cloud6: 57, cloud7: 58, cloud8: 59,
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
