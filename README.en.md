# Byobu Editor

[日本語](README.md) | **English** | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [한국어](README.ko.md)

![Byobu Editor](docs/assets/byobu-hero-wide.jpg)

**▶ [Open the web version](https://hashibamiiro.github.io/byobu-editor/)** (works in your browser)

A static editor/viewer for images, text, and audio — no installation required.
Load a `.charx` cartridge you have prepared, and play back or edit its text, images, and audio in sync.

A work is complete with just its text, images, and bundled audio, so it can be enjoyed even where no LLM or TTS is available.
LLM chat, local TTS, and image/sound-effect generation are extensions you can add later, once you have endpoints of your own to connect to.
Importing works and playing bundled audio happen inside your browser. When generating speech, the read-aloud text and related data are sent to the TTS server you specify.

https://github.com/user-attachments/assets/a907696c-a770-41d3-9f4b-fbe6f37a544a

![Four kinds of layout: Byobu, Reading, Gallery, and Read aloud](docs/assets/screenshot-stage.jpg)

*There are four kinds of layout: Byobu, Reading, Gallery, and Read aloud (example work). Switch how the sprites, text, and audio playback are arranged to suit the work or the scene.*

<details>
<summary>LLM chat screen (cut-in / stage)</summary>

![LLM chat screen with the cut-in display](docs/assets/screenshot-chat-cutin.jpg)

*Cut-in display: the conversation log on the left and seven character sprites on the right (example work). The LLM is an extension for which you provide your own endpoint.*

![LLM chat screen with the stage display](docs/assets/screenshot-chat-stage.jpg)

*Stage display: the conversation panel laid over a stage with a background (example work).*

</details>

![A scene in which Gofun makes tea for you](docs/assets/screenshot-scene-tea.jpg)

*An example of a character scene. When you choose the time of day on the left and the tea on the right, your choices are passed to the LLM, and the reply comes back with the scene as you chose it.*

Authors can freely assign the choices of a scene to suit the world of the work: background, time of day, expression, outfit, distance, and so on. The images, text, and audio change with the combination you choose, and that state is passed to the LLM as well. You can also send an action to the LLM and get a reaction with the scene as you chose it.

## Key features

- **Standalone cartridge playback**: `.charx` files are unpacked inside the browser, and their images, text, and audio play back as-is. Cartridges with bundled audio play without any TTS server.
- **Flexible layout**: Left/right and top/bottom splits, swapping the text and image panes, drag-adjustable pane boundaries, and individual show/hide toggles for image, text, and audio controls. Byobu / Reading / Gallery / Read aloud presets and a full-screen viewing mode are also available. Layout settings are saved per device.
- **Multi-character staging**: Up to seven character sprites on screen, character swaps, expression and outfit switching, and cut-in displays. Work axes such as scene and progress are defined by the work itself, with conditional display and preview-then-confirm switching.
- **Stage mode**: A stage display compositing transparent character sprites over backgrounds, plus cut-in / background-only / event-CG switching, speaker focus, expressions and reactions, and tracking of entrances, swaps, and rewinds. Staging can be edited too: character placement, expressions, backgrounds, CG camera moves, and more.
- **Sprite micro-motion**: Add breathing with an expanding ribcage, blinking, left/right sway around the chest and waist, and lip-sync matched to the voice. Authors can adjust shoulder and waist height and the sway range per character and outfit.
- **Expressions and breathing that respond**: During LLM chat, expressions and breathing change with the other party's reactions.
- **Background changes**: Have a background appear, change, or leave at the start or end of a line, with a fade. During chat, the background can change with the destination or action you choose on the board.
- **Text–audio sync**: Line-by-line playback, highlighting and auto-scrolling of the text as it plays, focus on the speaker, keyboard controls, and choosing the playback position from the text.
- **Script, cast, and sound production**: Create new works; add, delete, move, duplicate, and undo lines; register and manage characters; set entrance/exit animations; edit BGM, ambient sound, and sound effects; and manage assets.
- **Local TTS connection and voice editing**: Connect to your own local TTS server (such as Irodori-TTS) to generate speech. Includes multi-take generation, auditioning, A/B comparison and adoption, read-aloud text editing, acting tags, caption-specified TTS, and speech transcription (ASR). Turning on "Save on device" stores generated audio in the browser, per work.
- **Audio-bundled cartridge export**: Export a `.charx` with audio bundled in, preferring adopted takes. Saving and restoring via `.byobu` production files and production backup ZIPs is also supported.
- **LLM chat**: Connect to an OpenAI-compatible API and talk with registered characters, with stage and expression linkage. Includes Persona, lorebooks, non-destructive Regex, long-term memory, and an encrypted vault for API keys.
- **Image and sound-effect generation**: Generation studios that connect to local generation environments, NovelAI, and similar services, with scene summaries feeding into image generation. In "Scene" in the generation studio, you can show an image to an AI model that reads images and have it draft narration, lines, and sound effects. Edit the draft before putting it into the script, and use the image as the CG of that scene. The image is reduced in size and sent to the LLM endpoint you choose.
- **Engine and compatibility**: byobuEngine (Lua 5.4, Worker sandbox) enables work-side dynamic axes and state control. Importing RisuAI-format card prompts and `{{getvar::...}}` is also supported.
- **Multilingual UI**: The interface is available in Japanese, English, Simplified Chinese, Traditional Chinese, and Korean.
- **Themes**: Multiple color themes, switchable instantly. Screen sizes and aspect ratios for PC, smartphones, and tablets are supported.

## How to use

1. Open the [web version](https://hashibamiiro.github.io/byobu-editor/) and load a `.charx` cartridge. If you do not have one, use the sample cartridges below.
2. Click the text to choose a position; double-click, or use the Play through button, to start playback.
3. For works without bundled audio, specify a local TTS server endpoint in the settings screen to generate speech.
4. Choose a layout preset, or drag the pane boundaries to adjust the layout to your liking.

## Sample cartridges

Voiced sample works are available for download. Download a `.charx` file and load it from the work shelf.

- [Folding Screen of Seven Hues (Seven Views)](https://github.com/Hashibamiiro/byobu-editor/releases/tag/sample-seven-views-v1): five cartridges, with the text in Japanese, English, Simplified Chinese, Traditional Chinese, or Korean. The voices are in Japanese in all of them.
- [AI Sloppers!](https://github.com/Hashibamiiro/byobu-editor-sample/releases/tag/ai-sloppers-v1): five cartridges in a separate repository, an unofficial fan work. The text, Japanese voices, and character settings are different in each language.

## Browser permissions

No special permission is needed just to read or create works. You will only be asked about local network access when connecting to an LLM or TTS running on your own PC. Allowing "insecure content" or disabling security features is not required.

## Using it as an app (starting without an internet connection)

The web version works as it is, with nothing to install. If you also want to start it where there is no internet connection, turn on [Start without an internet connection] under [Use as an app], at the bottom of the work shelf or in the settings. The app itself (about 4 MB) is stored in your browser. From the next time on, it starts without a connection and can play the works you have saved and their bundled audio. This is off by default, and nothing is stored unless you choose it.

- Where works, chats, and API keys are kept does not change. Cloud AI and cloud voices still need an internet connection.
- You are told when there is a new version. The current version keeps running until you press [Update], or close every window and open it again.
- In supported browsers, [Open in its own window (install)] lets you open it as a separate window.
- On iPhone and iPad, an app added to the Home Screen keeps its works separately from Safari. Save a production backup first, then load it in the added app.
- You can turn it off at any time in the same place. Only the stored app is removed; your works are not affected.

## Privacy

Cartridges and settings are stored only inside your browser.
Speech generation with TTS sends the read-aloud text, voice ID, generation settings, and similar data to the endpoint. LLM chat, image generation, sound-effect generation, and ASR likewise send the necessary content to the endpoints you specify. Please use endpoints you trust.

Assume anyone holding a distributed cartridge can extract its contents. Secrecy of prompts and reference audio is not guaranteed.

## License

The Byobu Editor itself is provided under the PolyForm Strict License 1.0.0.
Only noncommercial use is permitted; modifying, redistributing, or bundling the editor itself is not permitted. It is source-available, not open source.

However, rights to cartridges and works you create belong to their respective authors.
You may use Byobu Editor for production purposes, including for the purpose of sale, and authors may sell and distribute their own cartridges and works, paid or free, provided they hold the necessary rights.
The LICENSE file also grants additional permissions covering the cartridges and works you create. See [LICENSE](LICENSE) for details. Notices for bundled libraries are collected in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Sample materials

All rights to the seven-colored characters that appear in the README, the introduction video, the sample works, and elsewhere (Yantar, Purpura, Cerulean, Gofun, Atrament, Robbia, and Shilu), including their images, names, settings, lines, and voices, belong to Hashibamiiro. They are not covered by this license or its additional permissions. Except for private viewing, quotation permitted by law, and the like, copying, modifying, distributing, publishing, using them commercially, or including them in your own cartridges or other works is not permitted. However, noncommercial derivative works (such as fan art) are permitted as long as they cannot be mistaken for official works. Redistributing the materials themselves, or including them in your own cartridges or other works, remains not permitted.

Note: The images (NovelAI / Nano Banana 3), voices (Irodori-TTS), sound effects (ElevenLabs), and music (Flow Music) in the samples and the introduction video were made with generative AI. The reference audio for the voices was also created with Irodori-TTS and is not a copy of any real person's voice.

## Contact

- Bug reports and requests: [GitHub Issues](https://github.com/Hashibamiiro/byobu-editor/issues)
- Announcements: X ([@hashibami_iro_](https://x.com/hashibami_iro_))
- Rights and private inquiries: byobu_editor.safehouse868@passinbox.com

## Development

Node.js 24 is recommended for building and testing locally. You do not need to install Node.js just to use the published web version in your browser.

```bash
npm ci
npm run dev
```

```bash
npm run build
npm test
```

Static files are generated into `dist/` (`vite.config.ts` is already set to `base: './'`).

## Repository contents

This repository contains no user images, text, audio, or logs. The mascot image in the README is project brand material, and reuse is not permitted.

---

## Detailed manual

Names in [brackets] are the labels shown on screen when the interface is set to English.

## Undoing added, deleted, moved, and duplicated lines

Adding, deleting, moving, and duplicating lines can be undone and redone up to 20 times within the same work. The history exists only in the browser's temporary memory and is lost when you reopen the page. It is also cleared when you save the text, switch works, or when it conflicts with an update made in another window.

- **Move a line**: From [Move line] in the footer, either move the line up or down by one, or choose whether it goes before (above) or after (below) a destination line. A preview shows how everything tied to line numbers will change — CG display ranges, sound ranges, scene and line direction, entrance timing, and so on — before you confirm. You cannot confirm a position the line cannot move to (its current position, or one that would make a range contradictory). If there is unsaved text, save it first.
- **Delete a line**: The deleted line, together with the takes and notes saved on the device for it, goes to this device's trash ([Deleted lines]). During the current session you can also take it back with [Undo structure change], but that history is lost when you close the page.
- **Deleted lines (trash)**: The list is loaded only when you open it, and you can preview the text, number of takes, and number of notes of the line you select. You can restore it near its original place, estimated from the lines that surrounded it when it was deleted, or at an insertion point in the current script. Its takes and notes come back with it. Deleting permanently asks for confirmation and cannot be undone.
- Entrances, exits, CGs, scenes, direction, and sound that were handed over to another line on deletion do not come back with the line. Only a background that was handed over returns to the original line, wherever you restore it, as long as it has not been changed since on the line that received it. The line trash can be saved only by choosing [Include deleted lines] in a production backup from the work shelf (off by default). It is separate from the asset trash. It is not included in .byobu files, lightweight backups, or viewing builds. If deleted lines remain on the device, do not replace everything; add the backup as separate works instead.
- **Change the speaker**: From the line heading in the script, you can choose anyone who is on stage after that line's entrances and swaps, or the narration. For the old audio, choose whether to release it from adoption (default), keep it, or hold it for confirmation. Old audio awaiting confirmation is not played in normal playback. Confirming the change resets the structure undo history.

## Editing stage direction

In script works that have a background and transparent sprites, [Direction editor] on the stage lets you adjust character placement, expressions, and backgrounds. On lines with an event CG, you can still edit the stage behind the curtain. Confirm your framing with [Save placement].

- The order of precedence is "This line only" → "From here to next scene" → "Work base placement". Scene boundaries are the scene settings saved in the script.
- While editing, you can move to another line by selecting its line number or its text. Changes to each target are shown with ● (one line), ◆ (start), a vertical line (continuing), and ↩ (back to base); ◇ marks a scene boundary.
- Normally you save with [Changed fields only]. A line setting keeps its difference from the scene at that point, and a scene setting keeps its difference from the base placement; anything not specified follows changes made at the level above. When a new scene starts, the framing just before it is the starting point. [Lock entire framing] and settings made in older versions are independent framings. If you save a locked framing again by field, values identical to the level above return to being inherited. The marks for each target show differences in saved settings only; they do not include movement from speaker emphasis or automatic placement during playback.

- The initial save range is the work base placement for line 1. From line 2 on, it is "From here to next scene" for lines with an event CG, and "This line only" for the others. Editing continues after you save or clear a setting. To finish, use the × at the lower right or press Esc.
- [Script marker] shows where each field — expression, horizontal position, background brightness, and so on — changes. You can also use it to find lines with event CGs.
- With Custom in the settings, you can copy an existing theme and adjust its seven colors. The color scheme is saved in the browser.

## Protecting production data (development version)

- Deleting a work asks for confirmation. Its logs and saved takes are lost as well, so save any work you need to a file first.
- **.byobu** is the production file for a single work. [Production save] on the work shelf saves the stage direction, presets, and the takes, adoptions, and notes saved on the device. Conversation logs are included only when you explicitly choose them. Loading the file adds it as a separate work. It is not encrypted, so be careful who you share it with.
- **Production backup ZIPs** are made on the work shelf, where you can choose all or selected works, and automatic, single, or split output. Splitting is done per work to stay within the limits. Save and restore each file separately. By default, works are added under new IDs. Replacing everything is possible only when you select all works in a complete single backup and confirm. Restoring from the settings screen only adds. Lightweight backups contain no assets or production audio, so the matching works and assets must be on the device. Backups are not encrypted and may contain endpoints and read-aloud text. Do not use them for distribution.
- **.charx** is for viewing. Exporting with bundled audio prefers adopted audio. To save takes you have not adopted, notes, and production presets, use .byobu.
- Temporary takes made while "Save on device" is off, and viewing layouts specific to the device, are not included in production files. Keep your original files separately as well.

### Clearing the setting of a field
Choose the save range under [Changed fields only], then select brightness, horizontal position, and so on in [Script marker]. With [↩], a line returns to the scene (or to the base if there is none), a scene returns to the base, and the base returns to its default. Until you press [Save placement], ↺ and ↻ undo and redo. If a setting with higher precedence covers what you see, choose the range of that setting. Under [Entire target], [Reset entire stage] applies to the background and everyone on stage. A dot inside a diamond means that a scene boundary and a line setting coincide.
### Event CGs across several lines
Select the starting line on the stage and open [Direction editor] → [CG editor]. Choose an image from the work, the last line it is shown on, and the direction and duration (0–5000 ms) of its entrance and exit, then press [Save CG]. The CG leaves after the audio of the last line has ended. When you play a single line, playback stays on that line. Opening it from a line in the middle edits the whole range. A range cannot overlap another CG. [Remove CG] does not delete the image asset. [To backstage] returns to the stage of the same line. Save CG changes and stage placement separately.

The data is kept in `art` on the starting line. `endLine` is the last line, counted from 1 and inclusive. If omitted, the CG covers one line as before. If `exitMs` is omitted, `ms` is used. Older versions that do not support ranges show the CG only on the starting line.
### Adding CG images and moving the camera
With [CG editor] → [+ Add image], choose a PNG, JPEG, or WebP (up to 128 MB and 48 megapixels each), then press [Save CG] to add the image and its direction to the work together. Images with the same name are told apart by a number. With [Revert changes], an unsaved image is not added. A saved asset remains even after the CG setting is removed. Images are not recompressed, and asset names taken from file names, as well as location data and the like inside an image, may remain in distributed files. Check before sharing.

Turn on [Camera move], then under [Start] and [End] adjust the zoom from 100 to 300% and the horizontal and vertical position from 0 to 100%, and try it with [▶ Preview motion]. 100% is the full view; differences in position show only when zoomed in. [Swap start/end] reverses moving in and pulling out. Under [Start] or [End], you can drag the image directly, zoom with the wheel or a pinch, and double-click or double-tap to return just that framing to the full view. After a preview, choose [Start] or [End] again to go on adjusting.

[Sync with audio] measures the actual length, using for each line in the range the adopted take, then bundled audio, then generated standard audio. Playback from a line in the middle takes the time of the preceding lines into account. No audio is generated for the measurement. If audio is missing, the specified time is used. With sync off, the move takes a fixed time as before (100–120000 ms) and begins at the starting framing even when playback starts in the middle. Either way, [Before gap] and [After gap] are taken out of the total time. If the two together are too long, they are shortened in proportion. The gaps apply to the picture only and do not delay lines or the exit of the CG.
While editing a CG, the ▾ above the × at the lower right hides the panel, and ▴ brings it back. You can go on adjusting the selected framing while it is hidden. × ends editing.

### Notes on distribution, restoring, and playback
In a viewing build, unused added images and sounds are excluded by default. Images from the original card that nothing seems to refer to are selected for compatibility, but you can exclude them from distribution one by one, or all at once with [Clear all candidates] (候補をすべて外す). Select only what is needed in the contents confirmation. Nothing is deleted on the production side. Assets of the original card, location data inside images, and the like may remain. Lightweight JSON contains no assets themselves, and restoring stops if the matching works or assets do not agree. To move a work to another device, use .byobu.

Lorebooks belonging to the work are included in the viewing build by default. Character settings (only for characters with "Send notes to the chat AI" on), regular expressions, and prompts for image generation are included only if you select them in the contents confirmation. "Shared" lorebooks and regular expressions are not included.

Turning the camera move off keeps its framing settings on the production side. Esc while typing a number restores only that field; Esc while previewing a move cancels the move. Pausing stops not only audio and camera, but also the entrance and exit of the CG and the wait before it leaves. A camera move with a fixed time carries on through automatic advance, and starts from the beginning when you explicitly play again.
### Title bars and asset management
[Direction], [Sound], and [Assets] open and close with the same icon. Direction editing is used with playback stopped and the stage shown. In sound editing, "Enabled in work" is what gets saved, while "Preview mute" applies only while you are editing. Changing the volume, moving a panel, or minimizing it does not interrupt a preview. If you choose [Inherit display names] (表示名を継承) for a viewing build, the display names are used for the trimmed files. Notes are not included.

A production save lets you choose display names (on by default) and asset notes (off by default) separately. Check what is included before sharing. Files that a device has renamed to .byobu.zip can also be opened from the work shelf without unpacking them. For production ZIPs on the work shelf, you can choose display names and notes (on by default) and the trash (off by default). Leaving out annotations also leaves out those inside the trash. Lightweight backups and exports from the settings leave out both.

On supported PCs, you can choose how files are matched before you select a folder: automatic, filename, parent folder name + filename, or manual.

In [Assets] → [Batch Replace], check the matches and assign files by hand where needed. In the trash you can swap a whole group at once, but restoring or permanently deleting part of it breaks up the group.

For sound in a viewing build, [Trim to the range in use] (使用範囲だけを切り出す) is the default. The chosen range becomes a 48 kHz, 16-bit WAV, which may increase the size. If the same source audio is also used for a line or for a full-range sound, the whole original is included as well, so check the warnings shown on export. With [Include the whole original file and keep the range setting] (元ファイル全体を収録し、範囲指定を残す), the recipient also gets the audio outside the range.

### Playback and ranges while editing sound
A line number in the text plays that line's mix; the text itself selects the line silently. [Play from here] plays continuously with the unsaved settings. Ambient sound and looping sound effects repeat without a gap by overlapping the end with the beginning. From the second round on, the cycle is shorter by the overlap (up to 1.5 seconds, or a quarter of the length for short sounds). For sounds cut to a beat, turn off [Smooth the loop seam] (it is off by default for BGM). For each sound, [Preview this line] plays the mix of its starting line, and [Preview asset] plays only that sound. [By start line] sorts only within the same kind.

In [Adjust on waveform] for one-shot sound effects, a white line shows the playback position. [Reset position] returns the sound to the start of the line. [Usage range] is the start and end, in milliseconds, within the original asset. [Reset to full range] cancels the trimming. The source audio itself is not altered during production.

### Timing and previewing sound effects
In [Sound editor], set the reference point and time offset of a one-shot sound effect. With a lead time, the effect normally sounds after the previous line has ended, and the next line starts after the time you set. [Overlap previous line] is meant for continuous playback. To compare, play from the line before the one in question.

On a PC, drag the heading of the sound editor to move it, and use [Reset position] to return it to where it was. Selecting numbered text does not start playback. On narrow screens, choose a line inside [Check in script · dialogue & preview]. Choose [Mix: dialogue + all enabled audio] or a single sound, then compare the unsaved settings with [Preview this line] or [Preview from previous line]. Adopted, bundled, and already generated audio is used; nothing new is generated. With [Up to previous line], the lead time in normal playback is limited to the last audio part of the line just before. With [Go back a specified time], the length of audio that is ready is used, and the effect can start from an even earlier line. To compare, play continuously from a line that includes the start of the leading sound. Audio that is not ready, and time before the point where playback started, are not guaranteed.

For one-shot sound effects, [Adjust on waveform] shows the line above and the effect below, and you can change when the effect sounds by dragging left and right or with ±50 ms. Each waveform is scaled separately, so their heights do not show relative volume. The audio file itself is not changed.

### Sound and distributing revised versions
`sounds` in the script is an array of id, kind (bgm / ambient / se), asset, start and end (counted from 1, both inclusive), volume (0–100), loop, and enabled. The optional smoothLoop (boolean) sets whether the loop seam is overlapped (if omitted: off for bgm, on for ambient and se). Like images and voice, the assets are stored in the work. If you exclude a disabled sound on distribution, its track is also left out of the viewing build. It remains in production saves.

For a revised version, check the candidates and the size excluded (an estimate before compression) in [Viewing Build contents confirmation]. Images referred to by the cast, expressions, outfits, or scenes are kept as in use even if no line shows them this time. References made by external extensions, naming conventions of your own, and the like cannot be detected, so leave the assets you need selected. Load the distribution file as a separate work and check it before sharing. This feature does not reduce the size of the work you produce from.
The asset trash is kept per work in this browser. It is not included in viewing builds or production saves. Deleting the work, deleting all data, or replacing everything loses the current trash, so save a production ZIP that includes it beforehand if you need it. Adding as a separate work does not affect an existing trash.

### Character manager
Open the character manager with [Character] on the toolbar to add, edit, and delete characters, and to set the stage background image and the narration voice.

- **Stage slot and starting on stage**: Choose slot 1–7 (on stage) or 0 (off stage, voice only). A free slot is suggested automatically, and you can also register someone in the same slot as an existing character to swap with them. You can also set whether the character is on stage from the start.
- **Voice ID, sprites, expressions, and outfits**: Manage each character's name, voice ID (TTS speaker ID), sprite and expression variants (expression names are guessed from file names when you add images), and outfit variants.
- **Background image and narration voice**: Set or remove the stage background image and set the voice ID of the narration (narrator) in the same panel.
- **Deletion protection**: Characters referred to by lines, entrances and exits, expression settings, or deleted lines (trash) are protected from being deleted by mistake.

### Showing, changing, and removing backgrounds
Select a line in the script editor and press [Background].

- **Timing**: Choose [At start (before this line)] or [At end (after this line)]. A change at the end takes effect after the audio of the line has finished.
- **Action**: Choose [Show or change image], [Remove background (characters stay)], or [Return to the work's default background]. [No changes] carries on the background before it. The default background is the image set in the [Character] panel.
- **Transition**: Choose a fade (0–3000 ms) or instant. Fades run only in continuous playback; when you move by selecting a line, that line's background appears at once.
- You can check your choice on the stage, but it is not saved until you press [Apply]. Images used as backgrounds are always included in the viewing build. If an image used for a background, board, pin, card, or axis is missing from the work, exporting a viewing build stops and shows where it is used (a production save is still possible).

**Changing it from the board**: In [World Edit], you can set a [Stage background on confirm] for map pins and cards. Opening the board, selecting something, or putting it into the draft does not change the background; it changes when you send the message. [Change background without sending] changes only the background (and, for a pin, the current location) without sending anything to the LLM. The change is recorded per chat and does not affect normal script playback. [Back to script background] undoes it.

Older versions that do not support background changes show only the default background. If you save again in an older version, these settings are not guaranteed to remain. The data format is described in [docs/backdrop.md](docs/backdrop.md) (Japanese).

### Creating a new work
With [Create a new work] on the work shelf, you can make a native Byobu work from scratch without an external `.charx`. Enter a title, the text of the first line, and optionally a background image and the first character (name, voice ID, and sprite or expression images). You can then go straight on to editing the script, direction, sound, and characters, and to exporting `.byobu` or `.charx` files.

### Entrance and exit animations, and taking read-aloud drafts with you
- **Entrance and exit animations**: For entrances, exits, and swaps in the script editor, you can set an animation (fade, slide, zoom, none, and so on) and its duration (ms) for each character. It applies both on the stage and in cut-ins. With "None" or 0 ms, the change is instant.
- **Taking read-aloud drafts with you**: Read-aloud drafts saved in voice editing are included in `.byobu` production saves and production backup ZIPs from the work shelf only if you explicitly turn that option on (off by default). They are not included in viewing builds (`.charx`).

### LLM chat, encrypted vault, and extended pipeline (Phase 3.0 / 3.1)
- **OpenAI-compatible LLM chat**: From [Chat] on the toolbar, talk with registered characters, with the stage and expressions linked. Chat history is stored separately from the main script (`db.sessions`). Swipes (`←`/`→`), regeneration (`↻`), pre-generated TTS and continuous automatic reading, and [Import into main story] are supported.
- **Encrypted vault for API keys**: By default, API keys are held in memory for the session only (erased when you close the tab). Optionally, they can be saved encrypted with a passphrase using Web Crypto (PBKDF2-SHA256 with 210,000 iterations + AES-GCM-256). They are never included in `.byobu` files, backup ZIPs, or `.charx` files. Old keys are cleared automatically when the origin of the endpoint changes, and keys are blocked from being sent over plain HTTP except to local addresses.
- **Prompt structure, persona, lorebooks, non-destructive Regex, and long-term memory**: For each connection preset you can set a system prompt, additional blocks, PHI, and the maximum context length. Also available are the `{{char}}` / `{{user}}` / `{{persona}}` / `{{cast}}` macros; an experimental role-play mode in which you take part as one of the characters; shared and work-specific lorebooks and non-destructive Regex (compatible with `character_book` and RisuAI Regex JSON); and long-term memory that runs entirely in the browser (automatic and manual summaries, pinning, hybrid search). [Delete all data] in the settings erases all of this data from the device as well.

### Connecting to Ollama Cloud / OpenCode Go

- **Ollama Cloud**: Sign in to Ollama on your own PC and choose "＋ Ollama Cloud". No API key is needed. Inference runs in the cloud.
- **OpenCode Go**: Check the intended use and your contract, and if necessary use a relay server that runs only on your own PC. No relay program is included.

[Connection steps, endpoints, and safety conditions for asking an AI to build a relay server](docs/llm-web-ja.md) (Japanese)
