# Nekuro design: warm paper, ink actions

The design system of the app: a dense desktop window, used with mouse and keyboard.

## The idea

A warm paper canvas, white surfaces, and near-black **ink** for text and for the one main action on the screen. A small family of pastel **tones** colors topics. Color is information: a tint says what something is about, and everything else stays neutral. Hierarchy comes from type size, weight and space, never from capitals, borders or icons in boxes.

## Tokens

Put this block into `src/ui/tokens.css` exactly as it is. No other file contains a color value.

```css
@font-face { font-family: Onest; src: url("assets/fonts/Onest-Regular.ttf"); font-weight: 400; }
@font-face { font-family: Onest; src: url("assets/fonts/Onest-Medium.ttf"); font-weight: 500; }
@font-face { font-family: Onest; src: url("assets/fonts/Onest-SemiBold.ttf"); font-weight: 600; }
:root {
  color-scheme: light dark;
  --font: Onest, "Segoe UI", sans-serif;
  --code: "Cascadia Mono", Consolas, monospace;
  --canvas: #fbf8f6; --side: #f7f3f0; --soft: #f3eeea; --surface: #ffffff;
  --ink: #221d1b; --ink-hover: #4a423f; --on-ink: #ffffff;
  --text: #221d1b; --text-2: #766c69; --text-3: #a89e9a;
  --link: #4f5bd5; --line: #ebe4df;
  --peach: #ffe6da;  --peach-fg: #5a2516;  --peach-mid: #9a4a33;
  --mint: #ddf3ea;   --mint-fg: #1f4e3d;   --mint-mid: #2f6b55;
  --lilac: #ece6ff;  --lilac-fg: #33276e;  --lilac-mid: #4b3a9e;
  --butter: #fff1d1; --butter-fg: #5c3b06; --butter-mid: #8a5a0b;
  --sky: #e1eefb;    --sky-fg: #183865;    --sky-mid: #2c5592;
  --rose: #fce3e3;   --rose-fg: #6e1d1d;   --rose-mid: #a23a3a;
  --sand: #f1ece8;   --sand-fg: #3a322f;   --sand-mid: #6f6461;
  --shadow-card: 0 1px 2px rgb(58 42 34 / 0.035), 0 3px 16px rgb(58 42 34 / 0.03);
  --shadow-float: 0 1px 3px rgb(58 42 34 / 0.06), 0 14px 34px rgb(58 42 34 / 0.1);
}
@media (prefers-color-scheme: dark) {
  :root {
    --canvas: #151211; --side: #1e1a19; --soft: #262120; --surface: #1e1a19;
    --ink: #f4eeea; --ink-hover: #d9d0cb; --on-ink: #1a1614;
    --text: #f4eeea; --text-2: #b0a5a1; --text-3: #7d7370;
    --link: #a5adf5; --line: #332c2a;
    --peach: #3b2219;  --peach-fg: #ffd9c8;  --peach-mid: #e7a68c;
    --mint: #16322a;   --mint-fg: #c9eedf;   --mint-mid: #8fcdb3;
    --lilac: #29223f;  --lilac-fg: #e2daff;  --lilac-mid: #b2a3f0;
    --butter: #3a2d12; --butter-fg: #ffe9b8; --butter-mid: #e2bb6a;
    --sky: #172a3f;    --sky-fg: #d3e5fa;    --sky-mid: #94b7e3;
    --rose: #3d1e1f;   --rose-fg: #fad4d4;   --rose-mid: #e59a9a;
    --sand: #2a2522;   --sand-fg: #ede5e0;   --sand-mid: #b3a7a1;
    --shadow-card: 0 1px 2px rgb(0 0 0 / 0.3), 0 3px 16px rgb(0 0 0 / 0.2);
    --shadow-float: 0 1px 3px rgb(0 0 0 / 0.4), 0 14px 34px rgb(0 0 0 / 0.45);
  }
}
```

- `--text-2` is for supporting text on canvas, side and surface. On `--soft` use `--sand-mid` instead.
- `--text-3` is only for disabled labels and chevrons, never for information.
- `--link` is only for addresses and for information that can be opened.
- Text on a tone always uses that tone's `-fg` (main) or `-mid` (secondary, icons), never the neutral ink or grey.

## Topics

| Tone | Topic in this app |
|---|---|
| butter | waits for the person: "Waiting for you", the 60-step question |
| mint | added lines, saved changes, tests that passed |
| rose | removed lines, deletions, failures, Qwen4 offline, lost connection |
| lilac | commands |
| peach | the plan and its active step |
| sky | information: memory was shortened, project notes were read |
| sand | neutral labels such as "Read only" |

Use a tone on small things: a pill, an icon disc, diff lines, one notice. Never tint a whole column or every card.

## Type

| Style | Size / line, weight | Use |
|---|---|---|
| title | 24/32, 600, letter-spacing -0.5px | one per screen: the empty states and dialog titles |
| heading | 17/24, 600, -0.2px | headings in answers, panel titles |
| strong | 14/20, 600 | folder names, file names, card titles, buttons |
| body | 14/20, 400; answers 15/24 | everything else |
| meta | 13/18, 400, `--text-2` | supporting lines, tool calls |
| caption | 12/16, 500 | pills, memory, times |
| code | 13/20, `--code` | code, diffs, commands, paths |

Numbers that change or line up use `font-variant-numeric: tabular-nums`.

## Shape, space, depth

- Corners: 8px rows and inline code, 12px code blocks, diffs and inputs, 16px cards and the message box, 24px dialogs, full for buttons and pills.
- Space: 4, 8, 12, 16, 20, 24, 28, 32px. 12 between related items, 28 between one exchange and the next.
- White cards on the canvas have `--shadow-card` and no border. Tinted surfaces have no shadow. `--shadow-float` is only for dialogs, the "Latest" button and the changes panel when it covers the conversation. Hairlines in `--line` separate columns and diff sections.

## Parts

- **Buttons** are pills, 32px high with 16px side padding, in `strong`. `primary`: ink with `--on-ink`. `tonal`: `--soft`. `ghost`: text only, `--soft` on hover. `danger`: `--rose` with `--rose-fg`. Icon buttons are 32px discs with a name and a tooltip.
- **One ink button on the screen.** While a card waits, it is Accept or Run once, and Stop is tonal. Otherwise it is Send, or the action of an empty state.
- **Left column**: `--side`. Rows are 32px high with 8px corners. Hover and selection are `--soft`; the selected row is also 600.
- **The person's message**: `--soft` block, 16px corners, on the right, at most 560px wide. **The agent's answer**: plain text on the canvas, left, full width of the column.
- **Tool call**: one `meta` line with a 16px icon in `--text-2`. No box until it is opened.
- **Approval card**: white card. First line: icon disc in the topic tone, file or command title in `strong`, then "+12 −3" in mint and rose, and the butter pill "Waiting for you". Then the diff or command. Then the buttons, main action first.
- **Diff**: code style on `--surface`. Added lines are `--mint` with `--mint-fg`, removed lines `--rose` with `--rose-fg`, both across the full width. Line numbers are in the tone's `-mid`, or `--text-2` on unchanged lines.
- **Message box**: white card with 16px corners. It grows with the text up to 8 lines. A round 32px ink Send button sits at the bottom right.
- **Choice of two** ("Read only" / "Read and edit"): a `--soft` track with a white thumb, built from real radio buttons.
- **Switch** (`settings.css`): a real checkbox with the role switch, a 40 by 24px track. Off: a 2px ring and a small thumb in `--text-2`. On: `--ink` with an `--on-ink` thumb.
- **Empty state**: directly on the canvas, no card around it: title, one sentence, one button. While no task is open it is the home screen (below).
- **Icons**: only `icon(name)` from `src/ui/assets/icons.js`, 16 or 20px.

## Rules

1. Sentence case. No capitals for emphasis, no letter-spacing above 0, no emoji.
2. No borders around cards, no icons in tinted squares (discs only), no gradients, no glow.
3. Every control can be hit easily (at least 28px) and has a name.
4. Focus is a 2px `--ink` outline with 2px distance.
5. Motion (changed 2026-12-15 at the person's request) lives in `src/ui/motion.css`: 120 ms for hover and press, 160 ms for leaving, 240 ms for arriving, a small overshoot (`--spring`) only for things that answer a press or finish. It moves only opacity and transform, and the height of an opening line. Something repeats only while something really goes on, and then in steps of 25 a second, because the model needs the graphics card. None with reduced motion.
6. What grows is updated in place. A row, an answer or a button is never replaced while it is on the screen: that loses clicks and selections and starts its motion again.

## Qwen, the pixel creature

`src/ui/character.js` (when he does what) and `src/ui/pixels.js` (his frames). A small black creature with two ears and a tail on a grid of 20 by 20 pixels, drawn in frames, eight a second. He is black in both modes (`--qwen`); on a dark page a one-pixel line around him (`--qwen-rim`) keeps him visible. What he holds uses the topic tones. 40px in the status line, 100px on the home screen and the setup page: always a multiple of his 20 pixels. He always shows something true:

| He | means |
|---|---|
| sleeps, Z | Qwen4 is not running |
| opens his eyes and stretches | Qwen4 starts |
| sits, blinks, looks at the pointer | ready |
| jumps, and shades drop onto his nose | a task begins |
| looks up, three dots appear | thinking |
| turns the pages of a book | reading the conversation or files |
| types on a laptop | writing an answer or a file |
| swings a hammer | a command runs |
| holds up a sign | waits for an OK |
| holds a magnifying glass | a web page is open |
| reaches for the mouse pointer | he uses the mouse and keyboard |
| jumps with both arms up, confetti | done |
| is dizzy | ended with an error |
| a drop of sweat | the graphics card is at 87 °C or slows down |
| a nightcap | night mode is on |

When he is ready and nothing happens, he now and then yawns, washes a paw, chases his tail or plays with yarn; a click on him gives hearts. In the hacker look, and in a task about a site's security, he wears a hood and then also types in ones and zeros, holds a radar, or ends with shades on.

He is decoration: the words next to him always say the same. With reduced motion he holds one frame.

## Status line

One line above the message box while a task runs: Qwen (40px), what he is doing (strong text), and on the right the steps, the time, the writing speed and the graphics card's temperature in `caption`. A long read of the conversation shows its share and a 2px `--peach-mid` bar. After the run it says how long it took, and it stays while a task is open. A card at 87 °C or slowing down is `--rose-mid`.

## Plan

One 32px line above the message box: a chevron, "Plan" in strong, and on the right how many steps are done in `caption`. A click folds the steps away; folded, the line also names the step Qwen is on, and it stays folded for the next tasks. Open, the list is at most 188px or 18% of the window high and scrolls, and the active step is kept in view: the conversation always has more room than the plan.

## Scrollbars

`src/ui/scrollbars.css`: a rounded thumb without a track or arrows, 4px wide in a 12px grip. Faint until the pointer is over what scrolls, then `--text-3`, and `--text-2` under the pointer.

## Long conversations

The page holds the last 60 messages and brings 60 more when the person scrolls near the top; the first message on the screen never moves. While Qwen works and the person is at the end, the earliest leave again. The search paints its places with the CSS Highlight API in `--butter`, the current one in `--butter-mid`.

## Home

`home-view.js`, while no task is open (Home in the left column, or Ctrl+N). From the top: the cat with a greeting and a few ways to begin, the latest five tasks next to the to-do list, then the days, the tokens and what they would have cost as an API. The chart shows only once there are tokens. A way to begin only fills the message box: the person sends it. Guessed numbers say that they are guessed. The phone has no to-dos and no numbers. The prices are typed into `home-text.js` with the day they were looked up: check them before a release.

## The panel about a website

`target.js` and `target-view.js`, one line above the status line, only for a task about a site's security or facts, or in the hacker look for every site he opens. Open while he works, folded when he is done. It shows only what one of his steps really showed, never a guess; what is missing is `--rose-mid`.

## The hacker look

Switched with /matrix or in Settings, This app. Only the colors (`tokens.css`, `[data-theme="matrix"]`), the letters, the corners (2px) and the thin lines change (`matrix.css`); layout and words stay. Here, and only here, a glow and letter-spacing are right. Signs fall behind the home screen, twelve pictures a second, and only while the window is in front: a conversation stays quiet, and the graphics card belongs to Qwen4. Red still means wrong and amber still means waiting. A new part with rounded corners goes into the list in `matrix.css`.

## The window's frame

No title bar (`src/main/frame.js`, `frame.css`): the top bars move the window, and Windows draws its three buttons over their right end, so that end stays free. Every control in a top bar needs `no-drag`, or it cannot be clicked.

## What is new

A dialog of 560px (`changelog-view.js`), once after an update: the glad cat (60px), "Welcome to" and the version, then New, Better, Fixed and Good to know as plain lists. Each line is one or two short sentences about what somebody can do now, not about the code. The list scrolls, the one button stays.

## Settings

800px wide: the pages at the left on `--side`, one page at the right. It always opens at the top of the first page. A page is white cards with rows: a name in strong, one plain sentence in meta, and a switch or a tonal button at the right. What only some people want to know is behind "Details". The first page begins with Qwen (40px) and what he may do right now, in full sentences that follow the switches. What belongs to a switch, such as the browser, shows only while the switch is on.

## Editing and going back

The pointer over one of the person's messages shows two 28px icon buttons at its left: "Edit this message" and "Go back to here" (on a touch screen they are always there). Editing turns the message into a white box with the same text, and its Send is the one ink button meanwhile. Going back asks first. Both say that everything after the message leaves the chat, and offer to undo the file changes made since then.
