# LocalProof

**LocalProof: grammar checking that never leaves your PC.**

LocalProof checks your spelling and grammar as you type and offers one-click fixes. An optional AI check finds the harder mistakes and says why each one is wrong. Everything runs on your own computer. Nothing you write is sent anywhere, and you need no account of any kind.

It is for people who want a grammar checker without handing their writing to an online service.

![LocalProof checking a paragraph](docs/screenshot.png)

## Start here

1. Download `LocalProof-Setup-<version>.exe` from the [Releases page](https://github.com/gitplots/LocalProof/releases).
2. Double-click it. Windows may say "Windows protected your PC". This appears because LocalProof is a small free app without a paid publisher certificate. Click **More info**, then **Run anyway**.
3. Follow the steps. LocalProof gets a Desktop icon and a Start menu entry.

LocalProof runs on Windows 10 and 11 (64-bit).

## What it does

- **Checks as you type.** Spelling, grammar and punctuation mistakes are underlined. The cards on the right say what is wrong and offer fixes. **Add to dictionary** teaches it a word; the **My words** tab lists them and can remove one.
- **Checks text in any app.** Select text in another program and press **Ctrl + Alt + G**. LocalProof checks it; **Paste back** puts the fixed text back. Whatever you had in LocalProof's editor is set aside and comes back afterwards.
- **Deep check with AI** (optional). It finds mistakes the rules miss, such as mixed-up words (their/they're, then/than, affect/effect), missing words and verbs that do not agree. You get one card per mistake, each with a reason. It checks your selection, or all the text if nothing is selected. LocalProof checks the AI's own work and drops a fix that does not fit the sentence.
- **AI rewrite** (optional). Improve clarity, make it concise, more formal, more friendly, or fix grammar only.
- **Five kinds of English.** American, British, Canadian, Australian and Indian.
- **Keeps your text.** What you type is saved as you go and is there next time you open LocalProof.
- **Open file, Save as, Copy all, Clear.** Buttons above the editor open a plain text file from this computer, save your text as a file, copy everything, or empty the editor. Ctrl + Z undoes Open and Clear.
- **Ignore this rule.** Any grammar or style suggestion has an **Ignore this rule** link that stops that kind of suggestion for good. Settings lists the ones you turned off, each with **Turn back on**.
- **Settings.** The **Settings** button at the top has the kind of English, light or dark theme, text size, the Ctrl + Alt + G hotkey on or off, whether your text is kept for next time, and starting LocalProof when you sign in.
- **Check for updates.** A button at the bottom of the window asks GitHub whether a newer version exists and tells you. It never downloads or installs anything by itself.
- **Stays ready.** Closing the window keeps LocalProof running near the clock, so Ctrl + Alt + G keeps working. Right-click its icon there to quit, or to tick **Start when I sign in**.

## Turning on the AI (optional)

Spelling and grammar checking works straight away. The AI features also need [Ollama](https://ollama.com), a free program that runs AI models on your own computer:

1. Install Ollama from ollama.com.
2. Open a terminal (search Start for "Terminal") and download a model:

```powershell
ollama pull qwen3:8b
```

3. Click **Check again** in the **AI rewrite** tab (or restart LocalProof). It picks the best model your computer can run, and shows which one under the **Deep check with AI** button. You can change it in the **AI rewrite** tab.

A larger model gives better results if your computer has the memory (16 GB or more). The first AI check can take up to a minute while the model loads. One AI check handles about 2,000 words; for longer text, select a part first.

Ollama's "cloud" models are never offered, because they would send your text off your computer.

## Your privacy

- LocalProof's window may only load its own files and talk to Ollama on your own computer (`127.0.0.1`). Every other web address is blocked.
- LocalProof contacts the internet at one time only: when you click **Check for updates**. It then asks GitHub (`api.github.com`) for the newest version number. Nothing about you or your writing is sent; GitHub sees your internet address, as any website you visit does. It never checks in the background, and nothing is downloaded: if there is a newer version, a button opens the download page in your own browser.
- Spelling and grammar rules run inside LocalProof itself, using [Harper](https://github.com/Automattic/harper).
- Settings and your dictionary are saved in `%APPDATA%\LocalProof\settings.json`, and the text in the editor in `%APPDATA%\LocalProof\draft.txt`, so it is there next time. Empty the editor to delete it, or turn off **Keep my text for next time** in Settings. Nothing else is stored.
- Ctrl + Alt + G uses the clipboard to copy your selection, then puts back what was on it before, pictures and formatting included. What LocalProof itself puts on the clipboard is kept out of Windows clipboard history (Win + V) and cloud clipboard. The copy that the other program makes when LocalProof presses Ctrl + C may still show in clipboard history.

## Known gaps

- The installer is not code-signed, so Windows shows a warning the first time.
- AI explanations can be wrong now and then, even when the fix is right. Read them with care.
- Ctrl + Alt + G has been tested in Notepad. Some programs block copying or pasting by key presses, and the hotkey then does nothing there.
- Windows only for now.

## Uninstall

Settings > Apps > Installed apps > LocalProof > Uninstall.

## Run it from the source code

You need Windows, [Node.js](https://nodejs.org) 22 or later and Git.

```powershell
git clone https://github.com/gitplots/LocalProof.git
```

```powershell
cd LocalProof; npm ci
```

```powershell
npm start
```

| Task | Command |
|---|---|
| Self-test (opens, checks a sample, saves a screenshot to `tools\selftest.png`) | `npm run selftest` |
| Self-test with the AI check | `npx electron . --selftest --deep` |
| Build the installer into `dist\` | `npm run dist` |
| Install, test and uninstall that installer | `powershell -File tools\installer-test.ps1` |

[CONTRIBUTING.md](CONTRIBUTING.md) has more, and [SECURITY.md](SECURITY.md) says how to report a security problem.

## Local checks

A few checks run on your own computer when you work on the code. `npm install` turns them on.

- **Before each commit**: [gitleaks](https://github.com/gitleaks/gitleaks) looks for secrets such as passwords and API keys in what you are committing. Install it once with `winget install Gitleaks.Gitleaks`.
- **Before each push**: `npm audit --audit-level=high` stops the push if a package LocalProof uses has a known high or critical security problem. It only reports; it never changes a package. Then [Semgrep](https://semgrep.dev) scans LocalProof's own code for security mistakes, with its usage reporting turned off. Install it once with `pip install semgrep`.

To skip them once in an emergency: `git commit --no-verify` or `git push --no-verify`.

## Credits

LocalProof is built on [Electron](https://www.electronjs.org), [Harper](https://github.com/Automattic/harper) (the grammar rules) and [fflate](https://github.com/101arrowz/fflate). The AI features use [Ollama](https://ollama.com), which you install separately. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists their licenses.

## License

LocalProof is free to use under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2). You may use it, change it and share it, at home or at work. You may not sell it or offer a product or service that competes with it. Each release becomes available under the Apache License 2.0 two years after it is published. See [NOTICE](NOTICE) and [third-party notices](THIRD-PARTY-NOTICES.md).

LocalProof is source-available, not open source in the OSI sense. LocalProof(TM) is a trademark of gitplots.
