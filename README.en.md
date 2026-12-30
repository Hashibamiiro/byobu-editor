# Byobu Editor

[日本語](README.md) | **English** | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [한국어](README.ko.md)

![Byobu Editor](docs/assets/byobu-hero-wide.jpg)

**▶ [Open the web version](https://hashibamiiro.github.io/byobu-editor/)** (works in your browser)

A static editor/viewer for images, text, and audio — no installation required.
Load a `.charx` cartridge you have prepared, and play back or edit its text, images, and audio in sync.

A work is complete with just its text, images, and bundled audio, so it can be enjoyed even where no LLM or TTS is available.
LLM chat, local TTS, and image/sound-effect generation are extensions you can add later, once you have endpoints of your own to connect to.
Importing works and playing bundled audio happen inside your browser. When generating speech, the read-aloud text and related data are sent to the TTS server you specify.

![Stage view with up to seven character sprites alongside the text](docs/assets/screenshot-stage.jpg)

*The stage display (example work): up to seven character sprites, the text, and audio playback on a single screen. Focus, expressions, and outfits change with the speaker.*

## Key features

- **Standalone cartridge playback**: `.charx` files are unpacked inside the browser, and their images, text, and audio play back as-is. Cartridges with bundled audio play without any TTS server.
- **Flexible layout**: Left/right and top/bottom splits, swapping the text and image panes, drag-adjustable pane boundaries, and individual show/hide toggles for image, text, and audio controls. Byobu / Reading / Gallery / Read aloud presets and a full-screen viewing mode are also available. Layout settings are saved per device.
- **Multi-character staging**: Up to seven character sprites on screen, character swaps, expression and outfit switching, and cut-in displays. Work axes such as scene and progress are defined by the work itself, with conditional display and preview-then-confirm switching.
- **Stage mode**: A stage display compositing transparent character sprites over backgrounds, plus cut-in / background-only / event-CG switching, speaker focus, expressions and reactions, and tracking of entrances, swaps, and rewinds. Staging can be edited too: character placement, expressions, backgrounds, CG camera moves, and more.
- **Sprite micro-motion**: Add breathing with an expanding ribcage, blinking, left/right sway around the chest and waist, and lip-sync matched to the voice. Authors can adjust shoulder and waist height and the sway range per character and outfit.
- **Expressions and breathing that respond**: During LLM chat, expressions and breathing change with the other party's reactions.
- **Text–audio sync**: Line-by-line playback, highlighting and auto-scrolling of the text as it plays, focus on the speaker, keyboard controls, and choosing the playback position from the text.
- **Script, cast, and sound production**: Create new works; add, delete, move, duplicate, and undo lines; register and manage characters; set entrance/exit animations; edit BGM, ambient sound, and sound effects; and manage assets.
- **Local TTS connection and voice editing**: Connect to your own local TTS server (such as Irodori-TTS) to generate speech. Includes multi-take generation, auditioning, A/B comparison and adoption, read-aloud text editing, acting tags, caption-specified TTS, and speech transcription (ASR). Turning on "Save on device" stores generated audio in the browser, per work.
- **Audio-bundled cartridge export**: Export a `.charx` with audio bundled in, preferring adopted takes. Saving and restoring via `.byobu` production files and production backup ZIPs is also supported.
- **LLM chat**: Connect to an OpenAI-compatible API and talk with registered characters, with stage and expression linkage. Includes Persona, lorebooks, non-destructive Regex, long-term memory, and an encrypted vault for API keys.
- **Image and sound-effect generation**: Generation studios that connect to local generation environments, NovelAI, and similar services, with scene summaries feeding into image generation.
- **Engine and compatibility**: byobuEngine (Lua 5.4, Worker sandbox) enables work-side dynamic axes and state control. Importing RisuAI-format card prompts and `{{getvar::...}}` is also supported.
- **Multilingual UI**: The interface is available in Japanese, English, Simplified Chinese, Traditional Chinese, and Korean.
- **Themes**: Multiple color themes, switchable instantly. Screen sizes and aspect ratios for PC, smartphones, and tablets are supported.

## How to use

1. Open the editor and load a `.charx` cartridge.
2. Click the text to choose a position; double-click, or use the Play through button, to start playback.
3. For works without bundled audio, specify a local TTS server endpoint in the settings screen to generate speech.
4. Choose a layout preset, or drag the pane boundaries to adjust the layout to your liking.

## Sample cartridges

- [Seven Views](https://github.com/Hashibamiiro/byobu-editor/releases/tag/sample-seven-views-v1) — a voiced sample in Japanese, English, Simplified Chinese, Traditional Chinese, and Korean.
- [AI Sloppers!](https://github.com/Hashibamiiro/byobu-editor-sample/releases/tag/ai-sloppers-v1) — a fan sample in five languages, in a separate repository.

## Browser permissions

No special permission is needed just to read or create works. You will only be asked about local network access when connecting to an LLM or TTS running on your own PC. Allowing "insecure content" or disabling security features is not required.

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

## Development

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

*The detailed manual is currently available only in the [Japanese README](README.md).*
