# Keep your own Ada source

Open **Personal source** in Setup, or **Settings > General > Manage source and updates**. Choose one source mode:

| Mode | What Ada keeps |
| --- | --- |
| Local Git | Source and evaluated changes on this PC, without a GitHub account |
| Fork URL | The repository URL you manage manually |
| GitHub CLI | A repository linked through the account signed into `gh` on this PC |

An existing local Ada Git checkout is optional. Otherwise, Ada provisions its managed source when self-change needs it. Choosing a checkout does not reset its branch or discard uncommitted files. Candidate preparation still requires a clean baseline and edits its own worktree.

**Create fork on GitHub** opens GitHub's fork page in your browser. **Create fork with GitHub CLI** explicitly creates a fork using your existing CLI sign-in. Install GitHub CLI and run `gh auth login` yourself before that action. Ada does not ask for a GitHub token in chat or store a second GitHub credential.

Linking a URL saves a source preference. It does not verify repository ownership, upload code, push branches or deploy a release. A GitHub fork follows its upstream visibility and access policy. A separate private repository provides an independent access policy; keep the upstream history needed to merge updates. Review source before publishing, especially if a formerly private upstream becomes public.

## Prepare an update

Choose **Prepare update with Ada**. This sends an owner request through the normal conversation, using the configured model. Provider costs can apply. Follow its task, inspect conflict decisions and checks, and review the resulting candidate before activation or publication.

If Setup finds adopted changes absent from the incoming installer, **Keep my changes > Merge with Ada** retains the installer's verified source outside the temporary setup directory and submits an idempotent merge request to the local server. Start Ada Server on that PC first. Setup does not wait for inference or replace the running version. A received request is not a completed merge. Failed or interrupted requests can be retried with the same identity.

Source bundles can have shallow Git history. Ada must establish the actual common ancestry before merging, then test the combined source and build both components from its qualified commit. A clean merge alone does not establish working behavior. The [replacement choice](recovery.md#update-a-customized-ada) remains available independently of models and GitHub.

## Own both components

Your personal release includes the client and server. Build and update them from the same evaluated source. Compatibility between modified forks or a modified client and a shared upstream server is unsupported. Existing protocol checks are not a promise that arbitrary source modifications work together.

Manage each server's source on that server PC. Client-only installations cannot use these controls to edit the connected host. Pairing and knowledge sync grant no remote shell or deployment authority. Remote source editing through SSH remains outside this feature.
