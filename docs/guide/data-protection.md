# Protect retained data

Open **Settings > General > Data protection** and choose **Set master password**. Installing Ada does not enable content encryption automatically.

Use a master password with at least 12 characters and keep it somewhere you can recover without this PC. Enter it only in Ada's password dialog. After you confirm it, Ada restarts and encrypts existing retained data. Let the progress window finish; an interrupted activation resumes on startup.

## Everyday use and recovery

Windows protects the local data key and unlocks it automatically for your account. You do not need to enter the master password each day. Use **Change master password** in the same section to replace the recovery password.

If Windows can no longer unlock the key, open **Ada Server** from Start and use **Data protection > Recover this PC**. Enter the master password. A wrong password leaves existing data in place. Losing both the usable Windows key and the master password means Ada cannot recover the encrypted content.

Recovery after removing Windows-protected key material has passed on the same host. Recovery under another Windows account or on another PC still needs qualification.

## What is protected

Encryption covers retained memory and task history in the database, managed attachments and imports, drafts, and managed local recovery copies. Credentials use Windows account protection. The data folder permits access to its owner, SYSTEM and Administrators.

Ordinary workspaces, development source, generated tool files, model temporary files and historical operational metadata are outside content encryption. Other unrestricted programs running as your Windows account can access unlocked data. Replacing plaintext files does not prove forensic erasure from an SSD.

## Use another PC

Update both PCs to a release with data-protection support before using encrypted [knowledge sync](../devices.md). Each server keeps its own local key. Pairing does not copy your Windows-protected root key to the other PC.

Encrypted **Export home** and **Import home** are currently blocked. Do not enable protection as a way to prepare a whole-home transfer. See [Move a server](moving-server.md) for the distinction between moving a home and syncing independent PCs.

The first permission change can take several minutes on a large data folder. Later startup verifies already-correct permissions without repeating the change.
