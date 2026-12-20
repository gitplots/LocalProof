# Third-party notices

LocalProof itself is licensed under the Functional Source License, Version 1.1, ALv2 Future
License (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). It includes or uses the following work by
others. Each keeps its own license.

## Shipped inside the installer

| Project | Version | License | Where it comes from | What it does here |
|---|---|---|---|---|
| Electron | 45.8.1 | MIT | https://github.com/electron/electron | Runs the app window. |
| Chromium and its parts (inside Electron) | 156.0.8078.157 | BSD-3-Clause and others | https://www.chromium.org | The browser engine inside Electron. |
| Node.js (inside Electron) | 24.24.0 | MIT and others | https://nodejs.org | Runs LocalProof's own code inside Electron. |
| harper.js | 3.2.0 | Apache-2.0 | https://github.com/Automattic/harper | The spelling and grammar rules. |
| fflate | 0.8.4 | MIT | https://github.com/101arrowz/fflate | Used by harper.js to unpack its data. |

These are all the packages in the installer: `npm ls --omit=dev --all` lists harper.js and
fflate, and Electron is the program that runs them.

Where the license texts are, once LocalProof is installed:

- **Electron**: `LICENSE.electron.txt` in the install folder.
- **Chromium, Node.js and the other parts inside Electron**: `LICENSES.chromium.html` in the
  install folder.
- **harper.js and fflate**: each one's own `LICENSE` file, inside the app (`resources\app.asar`,
  under `node_modules\harper.js` and `node_modules\fflate`).

Copyright notices, as each package states them:

- **Electron**: Copyright (c) Electron contributors. Copyright (c) 2013-2020 GitHub Inc.
- **harper.js**: Copyright 2024 Automattic Inc. Licensed under the Apache License, Version 2.0;
  a copy is at http://www.apache.org/licenses/LICENSE-2.0 and in the package's `LICENSE` file.
- **fflate**: Copyright (c) 2026 Arjun Barrett.

None of the shipped packages includes a separate NOTICE file (looked for in harper.js 3.2.0,
fflate 0.8.4 and Electron 45.8.1), so there is no further notice text to repeat here.
LocalProof uses harper.js and fflate as published, without changes.

## Used to build and check, not shipped

| Project | Version | License |
|---|---|---|
| [electron-builder](https://www.electron.build) | 26.18.1 | MIT |
| [Husky](https://github.com/typicode/husky) | 9.1.7 | MIT |
| [gitleaks](https://github.com/gitleaks/gitleaks) (installed separately) | | MIT |
| [Semgrep](https://github.com/semgrep/semgrep) (installed separately) | | LGPL-2.1 |

The build tools pull in further packages under MIT, ISC, BSD, Apache-2.0, BlueOak-1.0.0,
0BSD, Python-2.0 and WTFPL licenses. None of them is shipped in the installer.

## Installed separately by the person using LocalProof

| Project | License |
|---|---|
| [Ollama](https://ollama.com) | MIT |

The AI models you download through Ollama (for example Llama 3 or Qwen) each have their own
license, which you accept when you download them. LocalProof does not include any model.

## Own work

LocalProof's code, its icon (drawn by `tools/make-icon.mjs`) and its text are original to
this project. "LocalProof" is not connected with any other product of a similar name.
