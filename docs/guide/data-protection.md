# Protect retained data

Open **Settings > Memory > Data protection** and choose **Set master password**. Installing Ada does not enable content encryption automatically.

Use a master password with at least 12 characters and keep it somewhere you can recover without this PC. Enter it only in Ada's password dialog. After you confirm it, Ada restarts and encrypts existing retained data. Let the progress window finish; an interrupted activation resumes on startup.

## Everyday use and recovery

Windows protects the local data key and unlocks it automatically for your account. You do not need to enter the master password each day. Use **Change master password** in the same section to replace the recovery password.

If Windows can no longer unlock the key, open **Ada Server** from Start and use **Data protection > Recover this PC**. Enter the master password. A wrong password leaves existing data in place. Losing both the usable Windows key and the master password means Ada cannot recover the encrypted content.

Recovery after removing Windows-protected key material and migration between independent data directories have passed with native Windows protection. Physical testing under another Windows account or on another PC remains separate qualification.

## What is protected

Encryption covers retained memory and task history in the database, managed attachments and imports, drafts, local theme preferences, plugin state and action receipts, and managed local recovery copies. Credentials use Windows account protection. Both server and desktop plugin stores participate in protection activation. The data folder permits access to its owner, SYSTEM and Administrators.

Ordinary workspaces, development source, generated tool files, model temporary files and historical operational metadata are outside content encryption. Other unrestricted programs running as your Windows account can access unlocked data. Replacing plaintext files does not prove forensic erasure from an SSD.

## Use another PC

Update both PCs to a release with data-protection support before using encrypted [knowledge sync](../devices.md). Each server keeps its own local key. Pairing does not copy your Windows-protected root key to the other PC.

From 0.11.0, encrypted **Export home** and **Import home** support a one-time PC move using the source home's master password. The complete transfer is encrypted, including workspace and source files that are outside ordinary retained-content encryption. The new PC protects the recovered key for its own Windows account. Follow [Move a server](moving-server.md); provider credentials and device pairing must be set up again.

Startup checks the data folder before opening retained content. The opening window names the current permission operation and shows elapsed time. If another Ada process is protecting the same folder, it waits for that process, then checks the result. Already-correct permissions skip repair.

A permission operation has a five-minute limit. The server records its protection stage and measured timings in `server-startup.json`. Elapsed waiting does not count as new progress. See [Recovery](recovery.md#startup-delays) if startup fails.
