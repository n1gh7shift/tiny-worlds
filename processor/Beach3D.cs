// Logs every button and action on the 3D beach touchpanel.
// Watch it live in the processor's text console, or read /user/Beach3D.log.
using System;
using System.Collections.Generic;
using System.IO;
using Crestron.SimplSharp;
using Crestron.SimplSharpPro;
using Crestron.SimplSharpPro.CrestronThread;
using Crestron.SimplSharpPro.DeviceSupport;
using Crestron.SimplSharpPro.UI;

namespace Beach3D
{
    public class ControlSystem : CrestronControlSystem
    {
        // Digital joins. Keep in step with src/joins.js. The scene-switch joins (61-66) say which
        // scene is active, so the generic prop joins (100+) that several scenes share read in context.
        static readonly Dictionary<uint, string> Actions = new Dictionary<uint, string>
        {
            { 1, "Button: Day" }, { 2, "Button: Sunset" }, { 3, "Button: Night" }, { 4, "Button: Auto spin" },
            { 5, "Button: Shadows" }, { 6, "Button: Reset view" }, { 7, "Button: Sound icon" }, { 8, "Button: Mute" }, { 9, "Button: Debug info" }, { 10, "Bottom menu opened" },
            { 11, "Beach ball: tapped" }, { 12, "Beach ball: swiped" },
            { 21, "Boat (sailor)" }, { 22, "Towel (magic carpet)" }, { 23, "Sandcastle" }, { 24, "Umbrella" },
            { 25, "Sun / moon" }, { 26, "Sea (fish)" }, { 27, "Sand / seabed" }, { 28, "Plane caught (loop the loop)" },
            { 31, "Palm tree 1" }, { 32, "Palm tree 2" }, { 33, "Palm tree 3" }, { 34, "Palm tree 4" },
            { 41, "Rock 1 (turtle)" }, { 42, "Rock 2 (skipping stone)" }, { 43, "Rock 3 (geyser)" }, { 44, "Rock 4 (firework)" },
            { 45, "Rock 5 (octopus)" }, { 46, "Rock 6 (crab)" }, { 47, "Rock 7 (dolphin)" },
            { 51, "Cloud 1" }, { 52, "Cloud 2" }, { 53, "Cloud 3" }, { 54, "Cloud 4" }, { 55, "Cloud 5" },
            { 56, "Cloud 6" }, { 57, "Cloud 7" }, { 58, "Cloud 8" }, { 59, "Cloud 9" },
            // scene switches
            { 61, "Scene: Beach" }, { 62, "Scene: Winter" }, { 63, "Scene: Space" }, { 64, "Scene: Forest" }, { 65, "Scene: City" }, { 66, "Scene: Reef" },
            // shared props across the new scenes
            { 100, "Tree 1" }, { 101, "Tree 2" }, { 102, "Tree 3" }, { 103, "Tree 4" }, { 104, "Tree 5" }, { 105, "Pine 1" }, { 106, "Pine 2" },
            // winter
            { 107, "Snowman" }, { 108, "Cabin" }, { 109, "Frozen lake" }, { 110, "Snowball pile" }, { 111, "Fence" }, { 112, "Icicle" }, { 113, "Snow ground" },
            // space
            { 114, "Rocket (launch)" }, { 115, "Habitat dome" }, { 116, "Rover" }, { 117, "Dish / antenna" }, { 118, "Solar panels" }, { 119, "Flag" },
            { 120, "Astronaut" }, { 121, "Earth" }, { 122, "Alien 1" }, { 123, "Alien 2" }, { 124, "Regolith" },
            // forest
            { 125, "Campfire" }, { 126, "Pond (frog)" }, { 127, "Mushrooms 1" }, { 128, "Mushrooms 2" }, { 129, "Deer" }, { 130, "Bush 1 (bird)" },
            { 131, "Bush 2 (bird)" }, { 132, "Log / stump" }, { 133, "Ground" }, { 134, "Rock" },
            // city
            { 135, "Ferris wheel" }, { 136, "Fountain" },
            { 137, "Building 1" }, { 138, "Building 2" }, { 139, "Building 3" }, { 140, "Building 4" }, { 141, "Building 5" }, { 142, "Building 6" }, { 143, "Building 7" }, { 144, "Building 8" },
            { 145, "Car 1" }, { 146, "Car 2" }, { 147, "Car 3" }, { 148, "Car 4" },
            { 149, "Street lamps" }, { 150, "Traffic light 1" }, { 151, "Traffic light 2" }, { 152, "Neon sign 1" }, { 153, "Neon sign 2" }, { 154, "Food cart" }, { 155, "Street" },
            // reef
            { 156, "Treasure chest" }, { 157, "Octopus" }, { 158, "Clam (pearl)" }, { 159, "Anemone 1" }, { 160, "Anemone 2" }, { 161, "Anemone 3" },
            { 162, "Sea turtle" }, { 163, "Starfish" }, { 164, "Eel" }, { 165, "Amphora" }, { 166, "Fish school" }, { 167, "Open water (bubbles)" },
        };
        const uint VolumeJoin = 1;
        const string LogPath = "/user/Beach3D.log";
        const long MaxLogBytes = 1000000; // then it moves to Beach3D.old.log and starts again

        readonly object _lock = new object();
        int _count;

        public ControlSystem()
        {
            Thread.MaxNumberOfUserThreads = 20;
        }

        public override void InitializeSystem()
        {
            Log("Program started");
            Add(new Ts1070(0x0A, this), "TS-1070");
            Add(new XpanelForHtml5(0x03, this), "Browser");
        }

        void Add(BasicTriList panel, string name)
        {
            panel.OnlineStatusChange += (d, a) => Log(name + (a.DeviceOnLine ? " online" : " offline"));
            panel.SigChange += (d, a) => OnSig(name, a.Sig);
            var result = panel.Register();
            Log(name + " at IPID 0x" + panel.ID.ToString("X2") + ": " + result);
        }

        void OnSig(string panel, Sig sig)
        {
            if (sig.Type == eSigType.Bool && sig.BoolValue)
            {
                string what;
                if (Actions.TryGetValue(sig.Number, out what)) Log(panel + " | press " + (++_count) + " | " + what + " (digital " + sig.Number + ")");
            }
            else if (sig.Type == eSigType.UShort && sig.Number == VolumeJoin)
                Log(panel + " | Volume slider: " + sig.UShortValue + "% (analog " + sig.Number + ")");
        }

        void Log(string text)
        {
            var line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " [Beach3D] " + text;
            CrestronConsole.PrintLine(line);
            lock (_lock)
            {
                try
                {
                    var f = new FileInfo(LogPath);
                    if (f.Exists && f.Length > MaxLogBytes) File.Move(LogPath, "/user/Beach3D.old.log", true);
                    File.AppendAllText(LogPath, line + "\n");
                }
                catch (Exception e) { ErrorLog.Error("Beach3D log file: {0}", e.Message); }
            }
        }
    }
}
