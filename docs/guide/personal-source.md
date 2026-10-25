# Keep your own Ada source

Open **Source and updates** in Setup, or **Settings > General > Manage source and updates**. Setup detects an existing editable checkout and fills its path. If none exists, it explains how managed source works. Choose one source mode:

| Mode | What Ada keeps |
| --- | --- |
| Local Git | Source and evaluated changes on this PC, without a GitHub account |
| Fork URL | The repository URL you manage manually |
| GitHub CLI | A repository linked through the account signed into `gh` on this PC |

An existing local Ada Git checkout is optional. Otherwise, Ada provisions its managed source when self-change needs it. Choosing a checkout does not reset its branch or discard uncommitted files. Candidate preparation still requires a clean baseline and edits its own worktree.

**Create fork on GitHub** opens GitHub's fork page in your browser. **Create fork with GitHub CLI** explicitly creates a fork using your existing CLI sign-in. Install GitHub CLI and run `gh auth login` yourself before that action. Ada does not ask for a GitHub token in chat or store a second GitHub credential.

Linking a URL saves a source preference. It does not verify repository ownership, upload code, push branches or deploy a release. A GitHub fork follows its upstream visibility and access policy. A separate private repository provides an independent access policy; keep the upstream history needed to merge updates. Review source before publishing, especially if a formerly private upstream becomes public.

## Prepare an update

For an official Ada release, use **Recovery > Updates** to download a verified installer and open Setup. These checks use no model calls. The source tools below are for inspecting and combining source changes.

Choose **Prepare update with Ada**. This sends an owner request through the normal conversation, using the configured model. Provider costs can apply. Follow its task, inspect conflict decisions and checks, and review the resulting candidate before activation or publication.

If Setup finds adopted changes absent from the incoming installer, **Review update** opens a separate window before installation. First choose **Keep my plugins and changes > Prepare compatible update**. Setup combines the incoming source with retained package inputs and checks the resulting release without model calls. Your working Ada stays running during preparation. A successful build opens through **Review prepared update**, which verifies the exact bytes again before installation. [Plugin versions, source patches and recovery](plugins.md).

When changes conflict, **Repair with Ada** retains the verified inputs and starts a separate merge workspace. An installed or running Ada Server is not required. Saved model preferences and Windows-protected provider credentials are copied into that workspace, without copying notes or chat history. If no model is connected, choose **Open merge workspace**, configure a model there, then retry the repair. Local models still need to be loaded manually by their owner.

During preparation, the review window names the current operation and shows copied or verified bytes, a progress bar and elapsed time. Startup operations without a measurable total use a pending bar. Retrying verifies and reuses retained source.

Once the task starts, open the merge workspace for questions, conflict decisions, tests and the resulting installer. If its model becomes unavailable, select another model in that workspace and ask Ada to resume, or retry **Repair with Ada**. Both continue the retained task with the newly selected model. A received request is not a completed merge. Review the combined candidate before using its installer. **Stop merge** and closing Setup stop its owned processes while retaining source and work history for retry. Source settings remain available after installation. Setup never activates a model's candidate automatically.

Source bundles can have shallow Git history. Ada must establish the actual common ancestry before merging, then test the combined source and build both components from its qualified commit. A clean merge alone does not establish working behavior. The [replacement choice](recovery.md#update-a-customized-ada) remains available independently of models and GitHub.

## Own both components

Your personal release includes the client and server. Build and update them from the same evaluated source. Compatibility between modified forks or a modified client and a shared upstream server is unsupported. Existing protocol checks are not a promise that arbitrary source modifications work together.

Manage each server's source on that server PC. Client-only installations cannot use these controls to edit the connected host. Pairing and knowledge sync grant no remote shell or deployment authority. Remote source editing through SSH remains outside this feature.
