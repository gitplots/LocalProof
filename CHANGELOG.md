# Changes

## 0.3.0

- **Open file**, **Save as**, **Copy all** and **Clear** buttons above the editor. Files are plain
  text, up to 2 MB, and you pick them in the Windows file box. Ctrl + Z undoes Open and Clear.
- **Ignore this rule** on grammar and style suggestions switches that kind of suggestion off for
  good. Settings lists the ones you turned off, each with **Turn back on**. Spelling is never
  switched off this way.
- **Settings** button at the top of the window: kind of English, light or dark theme, text size,
  the Ctrl + Alt + G hotkey on or off, keeping your text for next time on or off (off also
  deletes the saved text), starting LocalProof when you sign in, and a button that opens the
  folder where LocalProof keeps its files.
- **Check for updates** button at the bottom of the window, next to the version number. It asks
  GitHub for the newest version only when you click it, sends nothing about you or your writing,
  and never downloads or installs anything: a newer version is reported, with a button that
  opens the download page in your browser.

## 0.2.1

First public release. LocalProof is now under the Functional Source License (FSL-1.1-ALv2). No changes to the app itself.

## 0.2.0

- **Smarter AI deep check.** One card per mistake, each with a plain reason. Built-in reasons
  for commonly mixed-up words. LocalProof checks the AI's fixes against the sentence and drops
  ones that do not fit.
- **Picks the best AI model** your computer can run, and shows which one it uses.
- **Clearer messages** when Ollama is not installed or has no models.
- **A Windows installer**, with Desktop and Start menu shortcuts and a normal uninstall.
- **Start when I sign in**, from the tray icon's menu.
- A sharper icon.
- **Keeps your text** between sessions, saved only on this computer.
- **My words** tab: see and remove the words you added to the dictionary.
- **Ctrl + Alt + G sets aside** what was already in the editor and brings it back afterwards.
- **Friendlier AI setup**: step-by-step help and a **Check again** button.
- The AI deep check works on the selected text if there is a selection, and explains when text is
  too long instead of failing.
- **Safety and privacy fixes:**
  - Ollama "cloud" models are never offered, so text cannot leave the computer through one.
  - A failed or empty AI answer can no longer replace your text.
  - Long texts no longer get cut off, and fixes that would delete whole sentences are dropped.
  - Ctrl + Alt + G now keeps pictures, files and formatting on the clipboard, keeps LocalProof's
    own clipboard use out of Windows clipboard history, and shows a notice if another program
    already uses the hotkey.
  - Ctrl + R can no longer reload the window and erase your text.
  - A damaged settings file is kept as a copy instead of being overwritten, and settings are
    saved safely.
- Electron 45.8.1, and safer build tools (electron-builder 26.18.1, tar 8).

## 0.1.0

- First version: spelling and grammar checks as you type, Ctrl + Alt + G for text in other
  apps, the AI rewrite tab, five kinds of English, and a personal dictionary.
