# Making a release

## Each release

1. Update `version` in `package.json`, and add what changed to [CHANGELOG.md](CHANGELOG.md).
2. Build the installer and test it end to end:

```powershell
npm run dist
```

```powershell
powershell -ExecutionPolicy Bypass -File tools\installer-test.ps1
```

   `tools\installer-test.log` must end with `DONE`, with `SELFTEST exit 0`, `INSTALL exit 0`
   and every `UNINSTALL ... True`.
3. Get the installer's SHA-256, so people can check their download:

```powershell
Get-FileHash dist\LocalProof-Setup-*.exe -Algorithm SHA256
```

4. Save and upload the change, then on GitHub: **Releases > Draft a new release**.
   - Tag: `v` and the version, for example `v0.2.0`, on `main`.
   - Title: `LocalProof` and the version.
   - Notes: that version's part of CHANGELOG.md, the SHA-256, and the line about the Windows
     SmartScreen warning from the README.
   - Attach `dist\LocalProof-Setup-<version>.exe`.
5. **Publish release**. Release immutability is on, so a published release's files and tag
   cannot be changed afterwards: check the file before publishing.

## Once, when the repository becomes public

GitHub offers some protections only for public repositories. After **Settings > General >
Danger Zone > Change visibility > Public**:

- **Settings > Advanced Security**: turn on **Private vulnerability reporting** (SECURITY.md and
  the issue forms send people there), **Secret Protection** and its **Push protection**.
- **Settings > Rules > Rulesets > New branch ruleset** for `main`: block force pushes and
  deletion, and require the **Windows** check to pass before a pull request is merged.
- **Settings > Actions > General**: keep **Require approval for all external contributors**
  for workflows from fork pull requests.
- Publish the first release (see above) so the README's download link works.
