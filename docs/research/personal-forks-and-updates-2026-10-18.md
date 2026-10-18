# Personal source repositories and updates

Investigated 2026-10-18 against GitHub's current documentation and Ada's source. No repositories, credentials, accounts, issues, runtime selections or Windows settings were changed. Recommendations below are not implemented features.

## Recommended first integration

Ship a browser-first personal-source manager. Offer **Keep changes locally**, **Connect a repository**, and **Create a fork on GitHub**. The last action opens `https://github.com/zF4ke/ada/fork` in the owner's browser, where GitHub handles sign-in, destination and creation. Return to Ada to select or enter the resulting repository. This supplies a short path without embedding a GitHub application secret or requiring GitHub CLI. Reuse an existing personal repository rather than requiring another fork. GitHub documents the browser creation flow and its account/policy restrictions. [Fork a repository](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/fork-a-repo)

The installer should offer these choices as optional source management. Installing or replacing the shared release must work without a GitHub account. Full merge/build work belongs in an already running Ada or a separate development worker. An installer must not depend on provider credits or an AI response before an owner can recover the app.

For a connected repository, save host, immutable GitHub repository ID, display name/URL, upstream identity, branch and last verified commit. Verify private repositories through an explicitly authorized credential; public metadata can be read anonymously. Repository names can change, so URL text alone is insufficient retained identity. Do not silently rewrite an existing developer checkout's remotes. [Get a repository](https://docs.github.com/en/rest/repos/repos#get-a-repository)

## Current privacy facts

Read-only `gh api repos/zF4ke/ada` returned repository ID `1383835521`, `private=true`, default branch `master`, `fork=false`, and `license=null`. No root `LICENSE` file was present. This is the current repository, not an assumed public distribution.

GitHub private forks stay private but remain connected to the upstream network and its applicable access policies. Public forks must remain public. Upstream owners can read forks in their network, and Git data can remain reachable within that network after deletion. A GitHub fork is therefore a collaboration mechanism, not a guarantee that personal code is secret from the upstream owner. Show the actual visibility and access relationship before publishing. [Fork permissions and visibility](https://docs.github.com/en/pull-requests/reference/forks)

Offer a separate private repository when independent access policy matters, with upstream tracked locally for updates. GitHub supports duplicating repositories independently of its fork mechanism. Preserve source history rather than deleting `.git` to make the copy private. [Duplicating a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/duplicating-a-repository)

Publishing source must be separate from knowledge sync. Never upload Ada's database, credentials, task workspaces, retained transcripts or diagnostic artifacts. Review tracked source changes too: generated commit messages and documentation can contain personal details even when runtime data directories are excluded. Removing leaked Git history later does not remove other people's clones or forks. [Sensitive-data removal](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)

## Authentication and API expansion

If later adding native creation, use `POST /repos/{owner}/{repo}/forks`, record the returned repository identity and poll boundedly for readiness. `202 Accepted` is not proof that Git objects are available. The current endpoint documents Administration-write plus Contents-read, or Repository-creation-write plus Contents-read permission sets for fine-grained tokens. GitHub App installations have additional source/destination access requirements, so this needs a real app-design decision. Pin the current supported API version explicitly; the retrieved examples use `2026-03-10`. [Create a fork](https://docs.github.com/en/rest/repos/forks#create-a-fork)

For a desktop-owned sign-in, GitHub's enabled device flow uses the registered client ID and does not require a client secret. Respect the returned polling interval, expiry, cancellation and `slow_down`. Registering the application and explaining its requested permissions remain prerequisites. Store access/refresh tokens through Ada's protected configuration, never in Git remotes, command arguments, source bundles or model context. Git HTTPS authentication is a separate credential-helper integration; creating a fork does not configure authenticated pushes. [OAuth device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)

An optional `gh` adapter can reuse an owner's existing CLI login and execute fixed argument arrays. Avoid `gh repo fork` defaults, which can rename `origin` to `upstream`; use explicit no-clone/no-remote behavior and configure only Ada-owned checkouts. Do not promise every `gh` token is safely stored: its documented fallback is plaintext when the system credential store fails. [CLI fork behavior](https://cli.github.com/manual/gh_repo_fork), [CLI credential storage](https://cli.github.com/manual/gh_auth_login)

## Preserving changes while updating

Ada already has useful boundaries. [Development provisioning](../../apps/server/src/self-change/development.ts) preserves retained branches; [running-source inspection](../../apps/server/src/self-change/source-inspection.ts) identifies the exact adopted revision; [candidates](../../apps/server/src/self-change/candidates.ts) create separate baseline/candidate worktrees and retain evaluations. [Source bundles](../../scripts/bundle-source.mjs) deliberately contain a depth-one checkout. They are exact source snapshots, not complete upstream ancestry.

Use that machinery for **Update and keep my changes**:

1. Freeze reviewed identities for installed client/server source, retained adopted commits, personal branch and chosen shared release. Keep both inputs recoverable.
2. Fetch only the configured repositories and required ancestry into an Ada-owned checkout. Deepen shallow history until a merge base exists; report unavailable history instead of treating it as unrelated code. Create a new candidate branch. [Git fetch](https://git-scm.com/docs/git-fetch)
3. Attempt an ordinary merge. If conflicts remain, a model can propose edits in that candidate with bounded tool authority. Show the changed behavior and unresolved conflicts. No force reset or automatic push belongs in this operation. Git's merge result can require explicit conflict resolution. [Git merge](https://git-scm.com/docs/git-merge)
4. Evaluate baseline and merged candidate, commit/build from the validated bytes, then use Ada's existing staged adoption and rollback. A model saying "merged" or Git accepting the tree does not establish application correctness. Recheck that adopted source did not change before switching.

GitHub's `merge-upstream` endpoint synchronizes a branch and returns `409` on conflict. It neither resolves conflicts with AI nor builds/tests Ada. Keep remote branch synchronization separate from local runtime adoption. [Sync a fork branch](https://docs.github.com/en/rest/branches/branches#sync-a-fork-branch-with-the-upstream-repository)

Retain a distinct **Use the shared release** choice that preserves data and retained source while explicitly replacing selected code. Existing [installer source checks](../../apps/desktop/src/setup/source-preservation.ts) bind replacement review to exact sealed selections and repeat it after shutdown. Fork metadata must not bypass these checks.

## Client and server ownership

One personal source repository owns both components. Build client and server artifacts from the same evaluated source by default. Show which repository/revision runs on **This PC** and on the **Connected server**, with an explicit update target. A client-only update cannot claim that the remote server was updated.

Current [device identities](../../packages/protocol/src/devices.ts) contain device ID, role and version, without a personal repository or protocol-contract identity. Add build/repository provenance and an explicit connection-contract identifier when implementing coordinated personal releases. Validate that contract before exchanging live commands. A fork name or matching version string alone cannot establish compatibility or trust.

The owner maintains both halves of a modified Ada. Cross-fork or modified-client-to-shared-server compatibility is unsupported; do not add a compatibility bridge. Pairing still requires authenticated device authorization. Repository identity does not grant it. [Devices](../devices.md) already places execution on the server PC and keeps credentials/tasks local during knowledge sync, consistent with [ADR 0004](../adr/0004-independent-knowledge-replicas.md).

Keep remote source administration and SSH out of this implementation. A remote server's update runs on that server through an independently authorized local operation. Knowledge sync, GitHub sign-in and client pairing must not acquire remote shell authority as a side effect.

## Verification before shipping

Use fake GitHub responses and disposable Git repositories for pending forks, existing repositories, private access denial, renamed identities, expired authorization, shallow history, divergent changes and conflicts. Verify no live branch changes before adoption, failed builds preserve running selections, replacement review races fail closed, source publication excludes private data, and a client-only update never mutates remote server source. This research ran none of those integration tests. Local read-only inspection confirmed `git.exe` and `gh.exe` are installed; no token values were read.
