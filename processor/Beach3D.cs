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
        // Digital joins. Keep in step with src/joins.js.
        static readonly Dictionary<uint, string> Actions = new Dictionary<uint, string>
        {
            { 1, "Button: Day" }, { 2, "Button: Sunset" }, { 3, "Button: Night" }, { 4, "Button: Auto spin" },
            { 5, "Button: Shadows" }, { 6, "Button: Reset view" }, { 7, "Button: Sound icon" }, { 8, "Button: Mute" }, { 9, "Button: Debug info" }, { 10, "Bottom menu opened" },
            { 11, "Beach ball: tapped" }, { 12, "Beach ball: swiped" },
            { 21, "Boat (sailor)" }, { 22, "Towel (magic carpet)" }, { 23, "Sandcastle" }, { 24, "Umbrella" },
            { 25, "Sun / moon" }, { 26, "Sea (fish)" }, { 27, "Sand" }, { 28, "Plane caught (loop the loop)" },
            { 31, "Palm tree 1" }, { 32, "Palm tree 2" }, { 33, "Palm tree 3" }, { 34, "Palm tree 4" },
            { 41, "Rock 1 (turtle)" }, { 42, "Rock 2 (skipping stone)" }, { 43, "Rock 3 (geyser)" }, { 44, "Rock 4 (firework)" },
            { 45, "Rock 5 (octopus)" }, { 46, "Rock 6 (crab)" }, { 47, "Rock 7 (dolphin)" },
            { 51, "Cloud 1" }, { 52, "Cloud 2" }, { 53, "Cloud 3" }, { 54, "Cloud 4" }, { 55, "Cloud 5" },
            { 56, "Cloud 6" }, { 57, "Cloud 7" }, { 58, "Cloud 8" }, { 59, "Cloud 9" },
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
