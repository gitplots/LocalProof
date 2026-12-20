# Contributing

Thank you for helping. LocalProof is a small project, so please open an issue to talk about
a change before you write a large one.

## What you need

- Windows 10 or 11.
- [Node.js](https://nodejs.org) 22 or later, and Git.
- [Ollama](https://ollama.com) with at least one chat model, if you change the AI features.

```powershell
npm ci
```

## How it fits together

| File | What it does |
|---|---|
| `main.mjs` | The main process: the window, tray icon, Ctrl + Alt + G, settings, the network lock, Harper and the calls to Ollama. Also the self-test. |
| `preload.cjs` | The only bridge between the window and `main.mjs`. |
| `renderer/` | The window: `index.html`, `style.css` and `renderer.js` (cards, underlines, the AI deep check's matching). |
| `tools/` | Test and helper scripts: the self-test runs from `main.mjs`; `installer-test.ps1` installs, tests and removes the built installer; `make-icon.mjs` draws the icon. |

## Rules

- **Nothing leaves the computer.** The window may only reach its own files and `127.0.0.1`
  (see `onBeforeRequest` in `main.mjs`). Do not add web fonts, analytics, update checks or
  any other online service.
- **No new runtime packages without a good reason.** Anything in `dependencies` is shipped
  inside the installer. Its license must allow that, and it must be added to
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- **Plain words for the person using it.** Messages in the app say what happened and what to
  do next, with no jargon.
- **Only code you wrote or may share.** Do not paste code from other projects unless its
  license allows it and you say where it came from.

## Check your change

Run the self-test. It opens LocalProof, checks a sample paragraph, prints what it found and
saves a screenshot to `tools\selftest.png`. Quit any running LocalProof from its tray icon
first, or give the test its own settings folder with `--user-data-dir`:

```powershell
npm run selftest
```

With Ollama running, test the AI check too:

```powershell
npx electron . --selftest --deep
```

To see the "no Ollama" message without stopping Ollama, point LocalProof at a closed port:

```powershell
$env:LOCALPROOF_OLLAMA_URL = 'http://127.0.0.1:9'; npm run selftest
```

Before a release, build the installer and run the full install test. It installs into a
throwaway folder, self-tests the installed copy, uninstalls it and puts your own shortcuts back:

```powershell
npm run dist
```

```powershell
powershell -ExecutionPolicy Bypass -File tools\installer-test.ps1
```

On GitHub, `.github/workflows/checks.yml` runs the syntax and engine checks and builds the
installer on every push and pull request. [RELEASING.md](RELEASING.md) has the steps for a release.

## Licence

LocalProof is under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE). By sending a change you agree that:

- your change is licensed to gitplots and to everyone else under the same licence, including its Apache 2.0 future licence;
- gitplots may also license your change under other terms, including a later version of the licence; and
- you have the right to send it (it is your own work, or its licence allows this, and you say where it came from).
