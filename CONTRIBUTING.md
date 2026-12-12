# Contributing to Sable

Everyone taking part in Sable follows the
[Code of Conduct](CODE_OF_CONDUCT.md).

Before opening a pull request, run:

```bash
mise run ci
mise exec -- pnpm test:e2e
```

Include tests for changed behavior. Keep pull requests focused and explain any changes that affect storage, authentication, or native capabilities.

After changing `crates/sable-core/src/protocol.rs`, run `mise run generate:types`
and commit `src/generated/protocol.ts`. `mise run check:types` checks for drift.
Both commands enable the optional `sable-core/typegen` feature for Specta.

## Certificate of origin

Every commit needs a `Signed-off-by` trailer matching its author, certifying
the [`DCO`](DCO):

```
Signed-off-by: Your Name <you@example.com>
```

`git commit -s` adds it from your `user.name` and `user.email`. Sign off under
the name you go by; a pseudonym you use consistently is fine. The `DCO` check
names any commit missing it: `git commit -s --amend --no-edit` fixes the last
one, `git rebase --signoff origin/main` a whole branch. Force-push with
`--force-with-lease`.

## AI-generated content

**Sable declines any contribution believed to include or derive from
AI-generated content, including ChatGPT, Claude, Copilot, Llama and similar
tools.**

Signing off means you understand the copyright and license status of what you
submit. For AI-generated output that status is ill-defined: training material is
often under restrictive terms, and open source terms are not all AGPL-3.0
compatible.

We kindly ask contributors to join [#next:sable.moe](https://link.sable.moe/#/%23next%3Asable.moe)
if they need help with the codebase instead of relying on the output of AI models.
We're always happy to support new contributors in creating their first PRs,
especially for [issues tagged "good-first-issue"](https://git.sable.moe/SableClient/sable-next/issues?q=&type=all&sort=relevance&state=open&labels=7&milestone=0&project=0&assignee=0&poster=0&archived=false).

## Release notes and versioning (Knope)

We use [Knope](https://knope.tech/) to turn change files into the changelog and the release. Its configuration is [`knope.toml`](./knope.toml), and it talks to Forgejo through the `[gitea]` section.

### Documenting a change

A change file is a Markdown file in `.changeset/` holding the semver bump and a user-facing summary. For any user-facing pull request, add one before requesting review:

- `pnpm run document-change` opens an interactive prompt, or
- create `.changeset/<descriptive-name>.md` by hand:

```md
---
default: patch
---

Short user-facing summary of the change.
```

Use `major`, `minor`, `feature` (listed under Features, released as a patch), `patch`, `docs` or `note`. The `internal` label skips the check for maintenance work with no user-facing impact.

### Release flow

- Every push to `main` runs `prepare-release`, which keeps a `release` pull request up to date: it bumps `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `Cargo.lock`, writes `CHANGELOG.md`, the Android changelogs under `fastlane/` and the Flatpak metainfo release entry.
- Merging that pull request runs `scripts/release/forgejo-release-pr.mjs release`, which tags `vYY.M.release` and creates the release. The tag starts the build.
- Both workflows need a `RELEASE_TOKEN` secret: a personal access token that can write contents and pull requests. The run token cannot start the tag build.
- After a release the build workflow publishes to the package repositories. Each step skips itself when its secret is unset: `AUR_KEY` (an SSH key for `sable-nightly-bin`, published on nightlies; stable releases ship as `sable` in Arch Linux's extra repository), `HOMEBREW_TAP_TOKEN` (a token for `SableClient/homebrew-sable` on Forgejo, installed with `brew tap SableClient/sable https://git.sable.moe/SableClient/homebrew-sable.git`), `HOMEBREW_GITHUB_TAP_TOKEN` (a token for the existing `SableClient/homebrew-sable` tap on GitHub, which gets the same cask) and `PLAY_SERVICE_ACCOUNT_JSON` (a Google Play service account key; uploads the universal AAB of stable releases to the `internal` track of `moe.sable.client`, which must already exist in the Play Console with its first upload done by hand).
- Flathub release updates use its built-in data checker and flathubbot. Maintain the published manifest in [`flathub/moe.sable.client`](https://github.com/flathub/moe.sable.client); this repository does not open automated Flathub pull requests.
- Preview a release with `pnpm run knope -- prepare-release --dry-run`, and validate the config with `pnpm run knope -- --validate`.
