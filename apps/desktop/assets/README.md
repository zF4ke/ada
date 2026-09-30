# Ada icon

Original lowercase Greek alpha for Ada, drawn as a vector with a teal gradient and transparent background. No font dependency. The source is `ada.svg`; `ada.png`, `ada.ico` and `tray.png` are generated assets. Setup uses the same mark in `ada-setup.svg` and `ada-setup.ico`.

Run `node scripts/build-icons.mjs` on Windows with Microsoft Edge installed to regenerate them. The ICO contains independently rendered 16, 20, 24, 32, 40, 48, 64, 128 and 256 pixel images. Packaging embeds that ICO in Ada.exe and the desktop uses it for the native window and tray. No network assets load at runtime.

Run `node scripts/build-setup-icon.mjs` to regenerate Setup's ICO.
