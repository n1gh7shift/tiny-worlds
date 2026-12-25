# Tiny Worlds

**[Play it in your browser](https://n1gh7shift.github.io/tiny-worlds/)**: drag to spin, pinch or scroll to zoom, and tap everything.

[![Nine of the scenes](docs/scenes.jpg)](https://n1gh7shift.github.io/tiny-worlds/)

Twenty-four low-poly 3D scenes you can spin around on a Crestron TSW-1060 / TSW-1070 / TS-1070 touchpanel, which also works as a clock and calendar. Built with three.js, using only CrComLib and WebXPanel from Crestron's CH5 tools, not the CH5 template. Switch scenes from the bottom menu; the old scene freezes and blurs behind a spinner while the next one is built.

- **Beach** — island, palms, boat, ball, sandcastle, rocks, clouds (turtle, crab, octopus, geyser, firework, dolphin, magic carpet…).
- **Winter** — an alpine valley with a chalet, skating rink, frozen waterfall, gondolas and a night aurora.
- **Space** — a moon base with a greenhouse, crew, rover, Earth in the sky and a rocket that flies round it and lands.
- **Forest** — an autumn clearing with a treehouse, campfire, stream, pond and woodland animals.
- **City** — a harbour city with an elevated train, traffic, a park, theatre, blimp and a night of windows and neon.
- **Reef** — an underwater reef with a treasure chest, octopus, clam, fish schools, a turtle and bioluminescence.
- **Rainbow** — the Sky Carnival Grand Prix: ten original racers on a rainbow track in space, with prism power-ups, overtaking, a position board and photo finishes.
- **Galaxy** — a spiral galaxy, the solar system with all eight planets in order plus Pluto, a black hole that swallows planets, a comet and a UFO.
- **Candy** — swirl lollipops that play a scale, candy canes, a gingerbread house, a chocolate pond and a candy train.
- **North Pole** — Santa's village with a lit tree, elves, presents and a sleigh that flies. It says Merry Christmas from 24 to 26 December.
- **Theme Park** — a roller coaster with a loop, a carousel, drop tower, pirate ship, teacups and fireworks.
- **Jungle** — monkeys, a gorilla, elephant, tiger, sloth and more around a waterfall and temple ruin.
- **Savannah** — zebras, lions, elephants, giraffes and more at a waterhole, with a stampede.
- **Dinosaurs** — a prehistoric valley with an erupting volcano, long-necks, a T. rex, a hatching nest and a geyser.
- **Toy Room** — a child's bedroom from toy height: a wooden train, tin robots, blocks, a playable xylophone, a wandering cat and a night-time toy parade.
- **Construction** — a working building site: diggers, a tower crane, a wrecking ball, and three buildings that go up a stage at a time as you tap.
- **Pirates** — a cove with two rival ships trading custard pies, a kraken in a bobble hat, buried treasure and a parrot that repeats your last tap.
- **Farm** — animals that each add a part to a tune, a working tractor and sheepdog, a prize pumpkin and a barn dance.
- **Haunted Hill** — a funny crooked mansion with ghosts, a skeleton band, a pumpkin choir and a midnight ball.
- **Castle** — a castle with a marmalade dragon and her youngster, feather-duster jousting, a silly catapult and a royal tournament.
- **Bug Garden** — a flowerbed at beetle height, with ants carrying a picnic, a caterpillar in rain boots, a cricket band, a downpour and a race.
- **Airport** — a small, hopeless airport with four daft airlines, runway sheep, a secret hangar, a storm and an air show.
- **Monster Trucks** — a packed stadium where a teapot, a sofa, a cactus, a walrus and a bathtub on huge wheels jump through a ring of sparkles.
- **Science Lab** — mix any two of six potions for 15 different daft results, from a giant duck to an upside-down room. A chart on the wall shows which are still to find.

Nearly everything reacts to a tap. The light follows the time of day, using sunrise and sunset for Sydney (`LAT` and `LON` in `src/daytime.js`). A banner plane flies over the clock and icons every 8 to 10 minutes, and they shift by a few pixels, to avoid screen burn.

## How it is built

`src/main.js` is a generic **host**: renderer, camera, sky, the cross-fading lighting engine, clock, banner plane, audio, the menu and the scene switcher. Each scene is one file, `src/scenes/<key>.js`, that plugs in through the contract in **`src/scenes/SCENE_API.md`**. Shared helpers live in `src/kit.js`. To add a scene, write `src/scenes/<key>.js`, register it in `src/scenes/index.js`, and add a `[data-scene]` button in `public/index.html`.

## Run it on your computer

Play the [web copy](https://n1gh7shift.github.io/tiny-worlds/), or run it from the code:

```
npm start
```

Builds the app and opens `dist/index.html` in the default browser (Windows). No panel or processor is needed. Run `npm ci` first in a fresh clone. Add to the address to jump about: `?scene=dino` opens one scene (the names are the files in `src/scenes/`), and `?webgl1` uses the older graphics mode.

## Build and load

Needs Node, `ch5-cli` (`npm i -g @crestron/ch5-utilities-cli`) and Python with `paramiko`.

```
npm ci
node build.mjs
python deploy.py <panel-ip>
```

`deploy.py` replaces the project on the panel. It asks for the password, or reads it from `PANEL_PW`.

Build options: `--plane-test` flies the plane every 30 to 45 seconds, `--plane-check` flies it every 15 seconds and shows the frame rate, `--no-archive` skips the `.ch5z`, and `--web` builds the public web copy in `out/web`, which leaves out Crestron's libraries. `npm run publish-web` builds that copy and puts it on the website.

## Button logging (optional)

`processor/` is a SIMPL# Pro program for a 4-Series processor. It logs every press to the console and to `/user/TinyWorlds.log`. The panel connects at IPID `0A`, a browser at `03`.

```
dotnet build -c Release processor
python deploy_processor.py <processor-ip>
```

This replaces program slot 1. The login comes from `CP4_AUTH`, as `user:password`. The join numbers are in `src/joins.js` and must match `processor/TinyWorlds.cs`.

## Tests

The scripts in `test/` drive the page in Chrome, from its default Windows location.

```
node test/scene.mjs <key> [day|sunset|night]   # build + screenshot ONE scene in isolation
node test/switch.mjs                            # load the real build, switch through every scene, check its joins
node test/ui.mjs <folder-for-screenshots>       # clock, menu, plane (beach-era checks)
```

`test/scene.mjs` swaps in a one-scene registry so a broken scene can't break the others' builds — handy when several scenes are being worked on at once. Screenshots land in `preview-shots/`.
