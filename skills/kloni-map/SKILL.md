---
name: kloni-map
description: Create a new mind map in Kloni, the Mac mind-mapping app, from a transcript, document, research, plan, repository or conversation. Use when the user mentions Kloni or a .kloni map, or asks for a mind map and uses Kloni. Creates new maps only; it does not edit existing ones.
---

# Make a Kloni map

Write the map as a Markdown outline, then let the script turn it into a map. Never write or edit the files inside a `.kloni` folder yourself: one structural mistake and the map will not open.

## Steps

1. Read all of the source before outlining it.
2. Write the outline to a temporary `.md` file, outside the library folder, in the format below.
3. Run the script:

   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/kloni-map.mjs" create outline.md
   ```

   (The script is `scripts/kloni-map.mjs` beside this file.)

4. Act on what it says:
   - **Created**: tell the user the map's name and that it is in Kloni's Maps list. Say in a sentence how you organized it. If the name ends in a number, a map with that name already existed and was left alone.
   - **Fix the outline**: nothing was written. Fix every line it names and run it again.
   - **Which folder is the library is not clear**: ask the user, then add `--library "<folder>"`. See below.
   - **Library: … the one Kloni used last**: there was more than one library folder. Tell the user which one the map went to.

## Find the library

Kloni keeps its maps in one folder, and it is one of these unless the user moved it:

- **Synced with iPhone (iCloud)**: `~/Library/Mobile Documents/iCloud~co~maketrue~kloni/Documents/KloniMaps`
- **On this Mac only**: `~/Documents/KloniMaps`

The second often still exists after the user turned on iCloud, so finding it does not make it the library.

- If the user has told you where their library is, now or before, use that folder with `--library`. When they tell you, remember it if you can.
- **In Claude Code**, run the script without `--library`: it looks in both and picks the one Kloni used last.
- **In Cowork**, the folder has to be connected before the script can see it, and the iCloud folder cannot be looked up before that. So do not settle for `~/Documents/KloniMaps` because it is the one you can see. If a Kloni library is already connected, use it. Otherwise ask one question first: "Is your Kloni library synced with your iPhone through iCloud, or only on this Mac? Settings > Library in Kloni shows it." Then ask to connect that exact folder.
- Never create a library folder.

## Other cases

**When you cannot reach the user's Mac** (Claude on the web or a phone), or Node is missing: run the script with `check` instead of `create` if you can, then give the user the `.md` file and tell them to choose **File > New from Import…** in Kloni.

**When asked to change an existing map**: say this skill only makes new ones, and offer a new map with the changes.

## What makes a good map

- **Title**: what the map is about, in a few words. It is also the map's name.
- **Main branches**: 3 to 7, each a real theme of the material, not "Introduction" or "Miscellaneous".
- **Labels**: a short phrase, about 2 to 8 words, that means something on its own. "Launch slips to March" beats "Timeline". Over 100 characters, the rest moves to the note.
- **Notes**: the explanation, evidence, numbers and quotes. A map whose substance is all in long labels is hard to read.
- **Depth**: usually 2 to 4 levels. Group a list of more than about 8 siblings.
- **Tasks**: only real actions someone has to take, not every point.
- **Dates, priorities, owners**: only when the source gives them. Never invent one. Put an owner in the label or the note.
- **Tags**: a few, reused across branches, for what cuts across the structure. None is fine.
- Write in the source's language unless asked otherwise.

## Format

```markdown
# Website relaunch

> What this map covers and where it came from. This is the title's note.

## Launch slips to March

> The agency needs three more weeks for the booking flow.
>
> A blank `>` line starts a new paragraph.

- [ ] Agree the new date with the agency #agency [date: 2027-01-15] [priority: high]
  > Maria asks on the Thursday call.
- [ ] Draft the customer email [status: doing]
- [x] Tell the board

## Booking flow is the main risk

- Payment provider not chosen
  - Stripe is the default
  - [Pricing comparison](https://example.com/pricing)
```

- **One `# Title`**, first. `##` to `######` are branches; `-` bullets go under them, nested by 2 spaces, never tabs. A heading cannot sit under a bullet: use nested bullets to go deeper.
- **A note** is every line starting with `>` right after its node. Inside it, ordinary Markdown works: bold, lists, tables, quotes (`> >`), code blocks. Code always goes in a note.
- **A task** is `- [ ]`, or `- [x]` when done.
- **At the end of the line, in this order**, each optional: `#tag`, `[status: open|doing|blocked|done|cancelled]`, `[date: YYYY-MM-DD]` or `[date: YYYY-MM-DD HH:MM]`, `[priority: high|medium|low]`. `[date: someday]` parks a task without a day. A status makes the node a task.
- **Tags** start with a letter. Anything else goes in backticks: `` #`2027` ``, `` #`client work` ``.
- **A link node** is a label that is only a link: `- [Label](https://…)`. Links in the middle of a sentence belong in the note.
- **Images** must be `https://` addresses: `![Alt](https://…)` on its own line right after the node, before its note.
