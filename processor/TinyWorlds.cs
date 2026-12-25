// Logs every button and action on the Tiny Worlds touchpanel.
// Watch it live in the processor's text console, or read /user/TinyWorlds.log.
using System;
using System.Collections.Generic;
using System.IO;
using Crestron.SimplSharp;
using Crestron.SimplSharpPro;
using Crestron.SimplSharpPro.CrestronThread;
using Crestron.SimplSharpPro.DeviceSupport;
using Crestron.SimplSharpPro.UI;

namespace TinyWorlds
{
    public class ControlSystem : CrestronControlSystem
    {
        // Digital joins. Keep in step with src/joins.js. The scene-switch joins (61-84) say which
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
            { 67, "Scene: Rainbow" }, { 68, "Scene: Galaxy" }, { 69, "Scene: Candy" }, { 70, "Scene: North Pole" },
            { 71, "Scene: Theme Park" }, { 72, "Scene: Jungle" }, { 73, "Scene: Savannah" }, { 74, "Scene: Dinosaurs" }, { 75, "Scene: Toy Room" }, { 76, "Scene: Construction" }, { 77, "Scene: Pirates" }, { 78, "Scene: Farm" }, { 79, "Scene: Haunted Hill" }, { 80, "Scene: Castle" }, { 81, "Scene: Bug Garden" }, { 82, "Scene: Airport" }, { 83, "Scene: Monster Trucks" }, { 84, "Scene: Science Lab" },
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
            { 137, "Art-deco tower" }, { 138, "Glass tower" }, { 139, "City hall" }, { 140, "Building site" }, { 141, "Theatre" }, { 142, "Cafe" }, { 143, "Walk-ups" }, { 144, "Hotel" },
            { 145, "Car" }, { 146, "Taxi" }, { 147, "Bus" }, { 148, "Fire engine" },
            { 149, "Street lamps" }, { 150, "Traffic light 1" }, { 151, "Traffic light 2" }, { 152, "Hotel sign" }, { 153, "Roxy sign" }, { 154, "Food cart" }, { 155, "Street" },
            // reef
            { 156, "Treasure chest" }, { 157, "Octopus" }, { 158, "Clam (pearl)" }, { 159, "Anemone 1" }, { 160, "Anemone 2" }, { 161, "Anemone 3" },
            { 162, "Sea turtle" }, { 163, "Starfish" }, { 164, "Eel" }, { 165, "Amphora" }, { 166, "Fish school" }, { 167, "Open water (bubbles)" },
            // rainbow
            { 170, "Kart: Marmalade" }, { 171, "Kart: Boltwick" }, { 172, "Kart: Lilypad Lou" }, { 173, "Kart: Commander Pip" }, { 174, "Kart: Sir Flipsworth" }, { 175, "Kart: Clover" },
            { 176, "Start arch" }, { 177, "Boost pad 1" }, { 178, "Boost pad 2" }, { 179, "Boost pad 3" }, { 180, "Rainbow planet 1" }, { 181, "Rainbow planet 2" },
            { 182, "Rainbow planet 3" }, { 183, "Rainbow star 1" }, { 184, "Rainbow star 2" }, { 185, "Rainbow star 3" }, { 186, "Rainbow star 4" }, { 187, "Rainbow star 5" },
            { 188, "Rainbow star 6" }, { 189, "Rainbow comet" }, { 190, "Grandstand" }, { 191, "Fireworks" }, { 192, "Track" },
            { 193, "Kart: Captain Crumb" }, { 194, "Kart: Professor Fizzwing" }, { 195, "Kart: Mossbert" }, { 196, "Kart: Zuzu" }, { 197, "Power-up prism" }, { 198, "Carnival islands" }, { 199, "Light loop" },
            // galaxy
            { 200, "Mercury" }, { 201, "Venus" }, { 202, "Earth" }, { 203, "Mars" }, { 204, "Jupiter" }, { 205, "Saturn" },
            { 206, "Sun" }, { 207, "Black hole" }, { 208, "Comet" }, { 209, "UFO" }, { 210, "Pulsar" }, { 211, "Galaxy core" },
            { 212, "Nebula" }, { 213, "Asteroid belt" }, { 214, "Shooting star" }, { 215, "Uranus" }, { 216, "Neptune" }, { 217, "Moon" }, { 218, "Pluto" },
            // candy
            { 220, "Giant lollipop" }, { 221, "Chocolate pond" }, { 222, "Gingerbread house" }, { 223, "Candy train" }, { 224, "Jelly bear" }, { 225, "Gingerbread person 1" },
            { 226, "Gingerbread person 2" }, { 227, "Cupcake" }, { 228, "Doughnut" }, { 229, "Ice-cream trees" }, { 230, "Candyfloss cloud 1" }, { 231, "Candyfloss cloud 2" },
            { 232, "Gumdrop 1" }, { 233, "Gumdrop 2" }, { 234, "Gumdrop 3" }, { 235, "Candy cane 1" }, { 236, "Candy cane 2" }, { 237, "Candy cane 3" },
            { 238, "Candy cane 4" }, { 239, "Candy cane 5" }, { 240, "Lollipop 1" }, { 241, "Lollipop 2" }, { 242, "Lollipop 3" }, { 243, "Lollipop 4" },
            { 244, "Lollipop 5" }, { 245, "Lollipop 6" }, { 246, "Lollipop 7" }, { 247, "Lollipop 8" }, { 248, "Sugar ground" },
            // northpole
            { 250, "Christmas tree" }, { 251, "Sleigh ride" }, { 252, "Santa" }, { 253, "Present 1" }, { 254, "Present 2" }, { 255, "Present 3" },
            { 256, "Present 4" }, { 257, "Present 5" }, { 258, "Present 6" }, { 259, "Elf 1" }, { 260, "Elf 2" }, { 261, "Elf 3" },
            { 262, "Red-nosed reindeer" }, { 263, "Reindeer" }, { 264, "Workshop" }, { 265, "Workshop clock" }, { 266, "North Pole" }, { 267, "Toy train" },
            { 268, "Penguin 1" }, { 269, "Penguin 2" }, { 270, "Stable" }, { 271, "Cottage 1" }, { 272, "Cottage 2" }, { 273, "Lamp posts" },
            { 274, "North Pole snow" },
            // theme park
            { 280, "Roller coaster" }, { 281, "Carousel" }, { 282, "Drop tower" }, { 283, "Pirate ship" }, { 284, "Chair swings" }, { 285, "Flower wheel" },
            { 286, "Teacups" }, { 287, "Popcorn stall" }, { 288, "Ice cream stall" }, { 289, "Balloon seller" }, { 290, "High striker" }, { 291, "Entrance arch" },
            { 292, "Hot-air balloon" }, { 293, "Crowd" }, { 294, "Park ground" },
            // jungle
            { 300, "Swinging monkey" }, { 301, "Hanging monkey" }, { 302, "Banana monkey" }, { 303, "Mother monkey" }, { 304, "Temple monkey" }, { 305, "Gorilla" },
            { 306, "Jungle elephant" }, { 307, "Tiger" }, { 308, "Sloth" }, { 309, "Snake" }, { 310, "Crocodile" }, { 311, "Tree frog" },
            { 312, "Toucan" }, { 313, "Red macaw" }, { 314, "Blue macaw" }, { 315, "Butterfly" }, { 316, "Waterfall" }, { 317, "Temple" },
            { 318, "Jungle flowers" }, { 319, "Jungle tree 1" }, { 320, "Jungle tree 2" }, { 321, "Banana plants" }, { 322, "Jungle bush" }, { 323, "Glowing mushrooms" },
            { 324, "Rope bridge" }, { 325, "River" }, { 326, "Jungle ground" },
            // savannah
            { 330, "Zebra 1" }, { 331, "Zebra 2" }, { 332, "Zebra 3" }, { 333, "Zebra 4" }, { 334, "Wildebeest" }, { 335, "Zebra foal" },
            { 336, "Lion" }, { 337, "Lioness" }, { 338, "Lion cub" }, { 339, "Elephant 1" }, { 340, "Elephant 2" }, { 341, "Elephant calf" },
            { 342, "Giraffe 1" }, { 343, "Giraffe 2" }, { 344, "Rhino" }, { 345, "Hippo 1" }, { 346, "Hippo 2" }, { 347, "Meerkats" },
            { 348, "Cheetah" }, { 349, "Ostrich" }, { 350, "Flamingos" }, { 351, "Eagle" }, { 352, "Warthogs" }, { 353, "Baobab" },
            { 354, "Acacia" }, { 355, "Termite mound" }, { 356, "Savannah campfire" }, { 357, "Waterhole" }, { 358, "Savannah ground" },
            // winter, more
            { 360, "Skater" }, { 361, "Sledging child" }, { 362, "Gondolas" }, { 363, "Winter fox" }, { 364, "Hare" }, { 365, "Winter owl" },
            { 366, "Winter deer" }, { 367, "Frozen waterfall" }, { 368, "Winter bridge" }, { 369, "Winter lanterns" }, { 370, "Log splitting" }, { 371, "Fire pit" },
            { 372, "Mountain yodel" }, { 373, "Aurora" },
            // space, more
            { 380, "Greenhouse" }, { 381, "Observatory" }, { 382, "Lab" }, { 383, "Lander" }, { 384, "Mining rig" }, { 385, "Fuel tanks" },
            { 386, "Golfer" }, { 387, "Jetpack astronaut" }, { 388, "Pad marshal" }, { 389, "Moonbase lights" }, { 390, "Satellite" }, { 391, "Moon shooting star" },
            // forest, more
            { 400, "Great oak" }, { 401, "Treehouse (raccoon)" }, { 402, "Rope swing" }, { 403, "Forest owl" }, { 404, "Tent (bear cub)" }, { 405, "Forest fox" },
            { 406, "Squirrel" }, { 407, "Hedgehog" }, { 408, "Rabbits" }, { 409, "Badger" }, { 410, "Ducks" }, { 411, "Stream" },
            { 412, "Forest lanterns" }, { 413, "Leaf pile" }, { 414, "Forest birds" },
            // city, more
            { 420, "Elevated train" }, { 421, "Helicopter" }, { 422, "Blimp" }, { 423, "Crane" }, { 424, "Clock tower" }, { 425, "Ferry / tug" },
            { 426, "Sailboat" }, { 427, "Suspension bridge" }, { 428, "Billboard" }, { 429, "Pedestrian" }, { 430, "Pigeons" }, { 431, "Harbour" },
            // dino
            { 440, "Big long-neck" }, { 441, "Second long-neck" }, { 442, "Long-neck calf" }, { 443, "T. rex" }, { 444, "Green three-horn" }, { 445, "Brown three-horn" },
            { 446, "Plate-back" }, { 447, "Crested mother" }, { 448, "Dinosaur nest" }, { 449, "Dinosaur babies" }, { 450, "Runner pack" }, { 451, "Flying reptile" },
            { 452, "Volcano" }, { 453, "Dinosaur geyser" }, { 454, "Tar pit" }, { 455, "Dinosaur waterfall" }, { 456, "Islet" }, { 457, "Dinosaur tree" },
            { 458, "Fern" }, { 459, "Singing mushroom" }, { 460, "Dragonfly" }, { 461, "Dinosaur lake" }, { 462, "Dinosaur ground" }, { 463, "Dinosaur sky" },
            // toys
            { 470, "Wooden train" }, { 471, "Alphabet blocks" }, { 472, "Tin robots" }, { 473, "Spinning top" }, { 474, "Jack-in-the-box" }, { 475, "Marble run" },
            { 476, "Toy car race" }, { 477, "Paper plane" }, { 478, "Bouncing balls" }, { 479, "Xylophone C" }, { 480, "Xylophone D" }, { 481, "Xylophone E" },
            { 482, "Xylophone F" }, { 483, "Xylophone G" }, { 484, "Xylophone A" }, { 485, "Xylophone B" }, { 486, "Xylophone high C" }, { 487, "Crayons" },
            { 488, "Dolls' house" }, { 489, "Tea party" }, { 490, "Cat" }, { 491, "Desk lamp" }, { 492, "Snail night light" }, { 493, "Star projector" },
            { 494, "Toy chest" }, { 495, "Bookcase" }, { 496, "Under the bed" }, { 497, "Night parade" }, { 498, "Rug" },
            // construction
            { 500, "Building" }, { 501, "Excavator" }, { 502, "Dump truck" }, { 503, "Bulldozer" }, { 504, "Mole mound" }, { 505, "Cement mixer" },
            { 506, "Road roller" }, { 507, "Forklift" }, { 508, "Tower crane" }, { 509, "Piano" }, { 510, "Wrecking ball" }, { 511, "Brick wall" },
            { 512, "Site hut" }, { 513, "Portable toilet" }, { 514, "Tea table" }, { 515, "Worker" }, { 516, "Site dog" }, { 517, "Traffic cones" },
            { 518, "Barriers" }, { 519, "Pipes" }, { 520, "Site sign" }, { 521, "Floodlights" }, { 522, "Puddle" }, { 523, "Mud" },
            // pirate
            { 530, "Soggy Biscuit" }, { 531, "Grumpy Gherkin" }, { 532, "Biscuit sails" }, { 533, "Gherkin sails" }, { 534, "Biscuit captain" }, { 535, "Gherkin captain" },
            { 536, "Pirate lookout" }, { 537, "Rope swinger" }, { 538, "Deck swabber" }, { 539, "Pulley pirates" }, { 540, "Kraken" }, { 541, "Treasure dig" },
            { 542, "Parrot" }, { 543, "Leaky Ladle tavern" }, { 544, "Smugglers' cave" }, { 545, "Rowing boat" }, { 546, "Sharks" }, { 547, "Message in a bottle" },
            { 548, "Floating barrel" }, { 549, "Pirate palm" }, { 550, "Pirate crab" }, { 551, "Pirate gull" }, { 552, "Friendly ghosts" }, { 553, "Lagoon" },
            { 554, "Cove cliffs" }, { 555, "Pirate sky" },
            // farm
            { 560, "Cow" }, { 561, "Pig" }, { 562, "Horse" }, { 563, "Sheep" }, { 564, "Sheepdog" }, { 565, "Goat" },
            { 566, "Hen" }, { 567, "Rooster" }, { 568, "Farm ducks" }, { 569, "Barn cat" }, { 570, "Farm fox" }, { 571, "Farm owl" },
            { 572, "Farm people" }, { 573, "Scarecrow" }, { 574, "Tractor" }, { 575, "Field" }, { 576, "Barn dance" }, { 577, "Farmhouse" },
            { 578, "Silo" }, { 579, "Windmill" }, { 580, "Giant pumpkin" }, { 581, "Vegetable patch" }, { 582, "Farm tree" }, { 583, "Farm pond" },
            { 584, "Farm grass" }, { 585, "Farm sky" },
            // haunted
            { 590, "Clock tower (midnight ball)" }, { 591, "Haunted house" }, { 592, "Haunted front door" }, { 593, "Haunted window" }, { 594, "Pipe organ" }, { 595, "Skeleton band" },
            { 596, "Pumpkin choir" }, { 597, "Cauldron" }, { 598, "Witch" }, { 599, "Suit of armour" }, { 600, "Haunted cat" }, { 601, "Spider" },
            { 602, "Bats" }, { 603, "Haunted gate" }, { 604, "Headstone" }, { 605, "Hedge maze" }, { 606, "Snail coach" }, { 607, "Dusting ghost" },
            { 608, "Little ghost" }, { 609, "Lampshade ghost" }, { 610, "Sleeping ghost" }, { 611, "Haunted lantern" }, { 612, "Haunted tree" }, { 613, "Haunted ground" },
            // castle
            { 620, "Clementine the dragon" }, { 621, "Pip the baby dragon" }, { 622, "Royal tournament" }, { 623, "King and queen" }, { 624, "Jousting knights" }, { 625, "Catapult" },
            { 626, "Archers" }, { 627, "Wizard" }, { 628, "Jester" }, { 629, "Blacksmith" }, { 630, "Sword in the anvil" }, { 631, "Drawbridge" },
            { 632, "Burble the moat snail" }, { 633, "Cook" }, { 634, "Castle beacon" }, { 635, "Village house" }, { 636, "Market stall" }, { 637, "Well" },
            { 638, "Castle farm animals" }, { 639, "Castle guard" }, { 640, "Castle tower" }, { 641, "Castle flag" }, { 642, "Tournament crowd" }, { 643, "Castle tree" },
            { 644, "Meadow" }, { 645, "Castle sky" },
            // bugs
            { 650, "Ants" }, { 651, "Ant nest" }, { 652, "Caterpillar" }, { 653, "Rhino beetle" }, { 654, "Garden snail" }, { 655, "Ladybird" },
            { 656, "Garden spider and web" }, { 657, "Cricket band" }, { 658, "Flowerpot town" }, { 659, "Pond skaters" }, { 660, "Bees" }, { 661, "Garden dragonfly" },
            { 662, "Hedgehog hill" }, { 663, "Worm" }, { 664, "Rain shower" }, { 665, "Puddle Cup race" }, { 666, "Garden tap" }, { 667, "Garden flower" },
            { 668, "Garden puddle" }, { 669, "Picnic" }, { 670, "Toadstool" }, { 671, "Strawberry" }, { 672, "Garden lamp" }, { 673, "Fireflies" },
            { 674, "Watering can" },
            // airport
            { 680, "Noodle Air plane" }, { 681, "Odd Sock plane" }, { 682, "Snail Air plane" }, { 683, "Teapot Air plane" }, { 684, "Control tower" }, { 685, "Terminal" },
            { 686, "Departures board" }, { 687, "Baggage train" }, { 688, "Baggage carousel" }, { 689, "Lemonade tanker" }, { 690, "Stair truck" }, { 691, "Marshaller" },
            { 692, "Pushback tug" }, { 693, "Airport fire engine" }, { 694, "Airport helicopter" }, { 695, "Biplane" }, { 696, "Lost balloon" }, { 697, "Secret hangar" },
            { 698, "Windsock" }, { 699, "Runway sheep" }, { 700, "Airport dog" }, { 701, "Air show" }, { 702, "Storm cloud" }, { 703, "Car park" },
            { 704, "Runway lights" }, { 705, "Airport grass" },
            // trucks
            { 710, "Teapot truck" }, { 711, "Sofa truck" }, { 712, "Cactus truck" }, { 713, "Walrus truck" }, { 714, "Bathtub truck" }, { 715, "Sparkle ring" },
            { 716, "Squashy cars" }, { 717, "Jellies" }, { 718, "Mud pit" }, { 719, "Judges" }, { 720, "Grand finale" }, { 721, "Commentators" },
            { 722, "Clown car" }, { 723, "Splodge the mascot" }, { 724, "Stadium mole" }, { 725, "Hot-dog stall" }, { 726, "Sausage dog" }, { 727, "Breakdown lorry" },
            { 728, "Pit crew" }, { 729, "Wind dancers" }, { 730, "Stadium crowd" }, { 731, "Tyre stacks" }, { 732, "Stadium floodlights" }, { 733, "Hay bales" },
            { 734, "Arena dirt" }, { 735, "Stadium sky" },
            // lab
            { 740, "Red potion" }, { 741, "Orange potion" }, { 742, "Yellow potion" }, { 743, "Green potion" }, { 744, "Blue potion" }, { 745, "Purple potion" },
            { 746, "Mixing vessel" }, { 747, "Discovery chart" }, { 748, "Professor" }, { 749, "Robot Crumbs" }, { 750, "Hungry plant" }, { 751, "Furniture chute" },
            { 752, "Invisible sweeper" }, { 753, "Tank creature" }, { 754, "Tortoise" }, { 755, "Gherkin choir" }, { 756, "Muddler machine" }, { 757, "Tickler coil" },
            { 758, "Telescope" }, { 759, "Glugaphone" }, { 760, "Big red button" }, { 761, "Portrait" }, { 762, "Cuckoo clock" }, { 763, "Rug neighbour" },
            { 764, "Lab window" }, { 765, "Lab floor" },
        };
        const uint VolumeJoin = 1;
        const string LogPath = "/user/TinyWorlds.log";
        const long MaxLogBytes = 1000000; // then it moves to TinyWorlds.old.log and starts again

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
            var line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " [TinyWorlds] " + text;
            CrestronConsole.PrintLine(line);
            lock (_lock)
            {
                try
                {
                    var f = new FileInfo(LogPath);
                    if (f.Exists && f.Length > MaxLogBytes) File.Move(LogPath, "/user/TinyWorlds.old.log", true);
                    File.AppendAllText(LogPath, line + "\n");
                }
                catch (Exception e) { ErrorLog.Error("TinyWorlds log file: {0}", e.Message); }
            }
        }
    }
}
