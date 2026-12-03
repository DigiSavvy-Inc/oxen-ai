# Studio from the command line

`scripts/studio.mjs` is a single-file client for the [token API](api.md), written for an AI agent to drive. It needs Node 20 or later and nothing else. Every run goes through `POST /api/generate` and the Oxen queue, the same as the web app, and the library marks it as an API run with the token's name.

```bash
export STUDIO_URL=https://studio.digisavvy.dev   # optional; this is the default
export STUDIO_TOKEN=dss_...                      # from Settings → API tokens; never commit it
alias studio="node /path/to/oxen-ai/scripts/studio.mjs"
```

If `STUDIO_TOKEN` is missing, every command exits 2 and says so. The CLI never prints the token and never sends it anywhere but `STUDIO_URL` (downloads use signed links, without it). `STUDIO_URL` must be `https`, or `http` on localhost.

## Commands

| Command | What it does |
| --- | --- |
| `studio whoami` | Token name, daily cap, spent today, what is left today, Oxen credits |
| `studio models [--mode <mode>] [--search <text>]` | Model id, display name, price |
| `studio model <id>` | The model's controls: reference slots (kind, required, max files), durations, resolutions, aspect ratios, audio |
| `studio upload <file>...` | Uploads and prints each `key` and `url` |
| `studio generate ...` | Queues a run (flags below) |
| `studio estimate ...` | Same flags as `generate`; prints the price and queues nothing |
| `studio status <id>...` | Each generation as Studio has it now |
| `studio wait <id>... [--out <dir>] [--timeout <s>]` | Polls until each one finishes; `--out` saves the files |
| `studio list [--source web\|api] [--since <date>] [--limit N]` | Library items, newest first (default limit 20) |
| `studio last-frame <id> [--out <file>]` | Saves a finished video's last frame (see below) |
| `studio tag <id> <tag>...` | Adds tags; existing tags stay |

There is no delete command.

### generate

```
studio generate --model <id> --mode <mode> --prompt <text | @file>
  [--image <file|key|url>]... [--video ...]... [--audio ...]...
  [--duration N] [--resolution R] [--aspect A] [--count N]
  [--audio-on | --audio-off] [--project <id>] [--profile <id>]
  [--note <text>] [--wait] [--out <dir>] [--timeout <seconds>] [--yes]
```

- Modes: `text-to-image`, `image-to-image`, `text-to-video`, `reference-to-video`, `video-to-video`, `text-to-audio`.
- `--prompt @shot.txt` reads the prompt from a file. Handles such as `@Maya` or `@Loft.wide` are sent as typed; Studio resolves them ([api-names.md](api-names.md)).
- `--image`, `--video`, `--audio` take a local file (uploaded first), a Studio key from `upload` (`u/...`), or a URL. Repeat them for more files; the order is `@Image1`, `@Image2`, …
- `--count` is 1 to 4.
- `--note` is up to 120 characters saying what the run is for. Studio shows it with the item.
- `--profile` works in another of your profiles for this command only.
- Before queueing, the CLI asks Studio for the price. A run priced above $5 needs `--yes`.
- `--wait` polls every 5 seconds until each output finishes (default limit 30 minutes, `--timeout` to change). `--out <dir>` implies `--wait` and saves `<generation id>.<ext>`.

After every `generate`, stderr says what the server attached and left out (the response's `names`): `attached:` handles, `not found, left as typed:` handles, and `left out:` lines. A dropped reference is the most common silent failure, so read it.

### last-frame

If the generation has a saved last frame, the CLI downloads it. If not, and `ffmpeg` is on the PATH, it takes the final frame from the video and, when the run asked for a last frame, saves it to Studio too. Without either it exits 1 and says so.

## Output and exit codes

stdout is one JSON object per command. `--human` prints a table instead. Progress and errors go to stderr.

| Exit | Meaning |
| --- | --- |
| 0 | Done |
| 1 | Studio refused (its error text is printed), could not be reached, or `--timeout` passed |
| 2 | Bad usage or missing config, including a run over $5 without `--yes` |
| 3 | A generation failed or was cancelled |
| 4 | The token's daily cap is used up (HTTP 402) |

## Examples

### An image

```bash
studio models --mode text-to-image --human
studio estimate --model <model id> --mode text-to-image --count 2
studio generate --model <model id> --mode text-to-image \
  --prompt "a red bicycle on wet asphalt, low sun" --aspect 16:9 --count 2 \
  --note "Sponsor deck, cover options" --wait --out renders/
# {"generations":[{"id":"8f1…","status":"succeeded","file":"renders/8f1….png",…},…],"names":null,…}
```

### Reference to video

```bash
studio model bytedance-seedance-2-5-reference-to-video   # check the image slot and durations
studio generate --model bytedance-seedance-2-5-reference-to-video --mode reference-to-video \
  --prompt "@Image1 walks into @Loft.wide and sits by the window" \
  --image maya-headshot.jpg --duration 8 --resolution 1080p --audio-on \
  --note "The Sponsor, shot 14" --wait --out shots/
# stderr: uploading maya-headshot.jpg
#         queued 2c7…
#         attached: @Loft.wide
```

`maya-headshot.jpg` is uploaded first and becomes `@Image1`; the gallery file labeled `wide` in `@Loft` is attached by Studio as `@Image2`.

### Extend a video

Use the finished clip's key as the continuation reference:

```bash
KEY=$(studio status 2c7… | jq -r '.generations[0].resultKey')
studio generate --model <model that takes a video reference> --mode video-to-video \
  --video "$KEY" --prompt "Continue @Video1: she stands and walks to the door" \
  --duration 5 --note "The Sponsor, shot 14 extension" --wait --out shots/
```

Run `studio model <id>` first: the model must list a `video` slot. For a model that starts from an image instead, take the last frame and pass it as the first image:

```bash
studio last-frame 2c7… --out shot14-end.jpg
studio generate --model <image-to-video model> --mode reference-to-video \
  --image shot14-end.jpg --prompt "She stands and walks to the door" --wait --out shots/
```

## Finding the runs later

```bash
studio list --source api --since 2026-12-01 --human
```

In the web app, past work has a Made in filter (All, Web app, API, then one token) once a token has made a run, and each API item shows the token's name, with the note in the opened view.
