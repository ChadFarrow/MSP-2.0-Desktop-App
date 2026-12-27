## MSP Studio Desktop Release

### Downloads
| OS | File | Notes |
|----|------|-------|
| **Windows** | `.msi` | **Recommended** — least likely to trigger antivirus |
| **Windows** | `.exe` | NSIS installer (may trigger antivirus false positives) |
| **macOS (Apple Silicon)** | `_aarch64.dmg` | M1/M2/M3/M4 |
| **macOS (Intel)** | `_x64.dmg` | |
| **Linux (Debian/Ubuntu)** | `.deb` | `sudo dpkg -i <file>` |
| **Linux (Fedora/RHEL)** | `.rpm` | |
| **Linux (Universal)** | `.AppImage` | Works on any distro |

> The `.sig`, `.tar.gz`, and `latest.json` files are for auto-updates — you can ignore them.

### Windows Users
The Windows `.exe` installer may be flagged by antivirus software (e.g., Avast, Windows Defender) as a false positive. This is a known issue with NSIS-based installers that are not signed with an EV code signing certificate — it is **not** malware.

**To avoid this, use the `.msi` installer** which is less likely to trigger false positives.

If your antivirus blocks the download:
1. Check your antivirus quarantine and restore the file
2. Add an exception for the MSP Studio installer
3. Or use the `.msi` installer instead

### macOS Users
This app is not signed with an Apple Developer certificate. To open it:
1. **Right-click** (or Control-click) the app
2. Select **Open** from the menu
3. Click **Open** in the dialog that appears

Or run this in Terminal after mounting the DMG:
```bash
xattr -cr /Applications/MSP\ Studio.app
```

### Linux Users
You may need to install webkit2gtk:
```bash
sudo apt install libwebkit2gtk-4.1-0
```
