# Kloni for Claude

Ask Claude for a mind map and it appears in [Kloni](https://kloni.app), ready to open and edit.

## Install it

You need [Kloni](https://kloni.app) on your Mac.

- **In the Claude app**: go to **Customize > Plugins > Add > Add marketplace**, enter `maketrueco/kloni-plugin`, then add Kloni from the list. Turn on **Sync automatically** to get new versions.
- **In Claude Code**: run `/plugin install kloni --marketplace maketrueco/kloni-plugin`.

## Use it

- "Make a Kloni map of this meeting transcript."
- "Turn the roadmap in this repo into a Kloni map, with the open items as tasks."
- "Map the main arguments of this paper in Kloni."

Claude writes an outline, a script checks it, and the finished map is added to your Kloni library folder as a new map. It never changes or replaces a map you already have.

## Where it works

- **Claude Code** on your Mac: straight into your library. It needs Node 18 or later.
- **Cowork** in the Claude desktop app: Claude asks where your Kloni library is, then asks to connect that folder. **Settings > Library** in Kloni shows whether it is in iCloud or on this Mac only.
- **Claude on the web and on a phone** cannot reach your library. Claude gives you a Markdown file instead, which **File > New from Import…** in Kloni turns into the same map.

## Data

The script runs where Claude runs and connects to nothing. It reads the outline Claude wrote, looks for your library folder and lists it to find a free name, checks when your maps were last edited if it finds more than one library, and writes one new map there. It does not open your other maps.

## Help

Questions, problems and security reports: [kloni.app/support](https://kloni.app/support). The plugin is under the [MIT license](LICENSE). Kloni itself is a separate app with its own terms.
