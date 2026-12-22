# Beach 3D

A 3D beach you can spin around on a Crestron TSW-1070 or TS-1070 touchpanel, which also works as a clock and calendar. Built with three.js, using only CrComLib and WebXPanel from Crestron's CH5 tools, not the CH5 template.

Nearly everything reacts to a tap: the ball, boat, palms, towel, sandcastle, rocks, clouds and the banner plane. The light follows the time of day, using sunrise and sunset for Sydney (`LAT` and `LON` in `src/daytime.js`). The plane flies over the clock and icons every 8 to 10 minutes, and they shift by a few pixels, to avoid screen burn.

## Build and load

Needs Node, `ch5-cli` (`npm i -g @crestron/ch5-utilities-cli`) and Python with `paramiko`.

```
npm ci
node build.mjs
python deploy.py <panel-ip>
```

`deploy.py` replaces the project on the panel. It asks for the password, or reads it from `PANEL_PW`.

Build options: `--plane-test` flies the plane every 30 to 45 seconds, `--plane-check` flies it every 15 seconds and shows the frame rate, and `--no-archive` skips the `.ch5z`.

## Button logging (optional)

`processor/` is a SIMPL# Pro program for a 4-Series processor. It logs every press to the console and to `/user/Beach3D.log`. The panel connects at IPID `0A`, a browser at `03`.

```
dotnet build -c Release processor
python deploy_processor.py <processor-ip>
```

This replaces program slot 1. The login comes from `CP4_AUTH`, as `user:password`. The join numbers are in `src/joins.js` and must match `processor/Beach3D.cs`.

## Tests

The scripts in `test/` drive the page in Chrome, from its default Windows location. Build first, then for example:

```
node test/ui.mjs <folder-for-screenshots>
node test/joins.mjs 0
```
