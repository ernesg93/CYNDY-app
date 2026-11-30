# CYNDY release operation

CYNDY is a static, Android-first PWA. A release changes the application shell, not the device-local IndexedDB records. Use synthetic data for verification.

## Prepared release transition (not yet activated)

The proposed configuration generates release proposals on `release-preparation` without publishing GitHub Releases or creating release tags; `main` remains Cloudflare production. A proposal is not proof of production deployment. Until this change is merged, the existing workflow on `main` remains effective; do not assume this local change disables it. The preparation branch and its protection were established previously, but this proposal-only configuration has not been verified remotely.

### Safe migration gate

1. Obtain separate owner authorization before changing repository settings, touching PR #83, enabling automation, publishing or promoting. Leave PR #83 and production unchanged. `RELEASE_PLEASE_ENABLED` was paused; do not enable it to prepare proposals, since the old `main` workflow uses it and could run on a push or manual dispatch.
2. With automation paused, inspect current `main`, PR #83 (base, head, version and state), existing releases, tags, manifest and untagged merged release PRs. Decide explicitly how to handle #83 and reconcile any version/tag or history differences; do not close, retarget, merge or duplicate it by assumption. Confirm the next calculated version and tag are unused and refer to the intended commit; stop on ambiguity or collision. The published tag may point to a preparation-branch commit, not the eventual production merge commit.
3. Verify `release-preparation`, its protection and the installed workflow before any activation. Review how changes and hotfixes flow into it and back from production; prevent divergence and accidental direct production merges. CI and CodeQL run on PRs targeting either branch, while their push triggers remain on `main`; required checks and branch protections are separate repository settings.
4. Only after checking the branch, workflow, pending PRs and next version, obtain explicit authorization to enable preparation. Both push and manual runs require the distinct repository variable `RELEASE_PREPARATION_ENABLED` to be `true` and the workflow ref to be `release-preparation`; `target-branch` explicitly directs Release Please there. Leave `RELEASE_PLEASE_ENABLED` false. Each manual execution also requires separate owner authorization. Manual dispatch on `main` skips this job, but old workflow revisions and other automation are not disabled by this guard.
5. Review any generated PR targeting `release-preparation`, its version, notes and checks. This workflow is configured not to publish a GitHub Release or create release tags, including after a release PR merge; merging still requires separate authorization. The candidate publication path described below is not activated and needs separate authorization. Separately authorize production promotion, review the exact prepared tree in a PR to `main`, verify checks and Cloudflare deployment, and record the deployed commit and version. Reconcile later production fixes before the next release.

This is a migration plan, not evidence that the proposal-only workflow, its PR lifecycle, version calculation, publication or promotion has been tested remotely. No credential changes are required by this configuration.

## Explicit prepared-release publisher (candidate; not activated)

The candidate publisher adds a `publish` operation to the existing manually dispatched Release Please workflow. It is separately guarded by `RELEASE_PUBLICATION_ENABLED=true` and accepts the expected version, preparation merge commit and merged release PR number. A normal preparation dispatch defaults to `prepare`; push events cannot publish. Do not enable or dispatch publication without a separate owner decision. This candidate has not been verified against the live GitHub Actions runtime.

Before dispatch, review the release PR and its required checks, separately authorize and merge it into `release-preparation`, then identify the exact merge commit and version. The publisher refuses a different branch or dispatch commit, an unmerged or non-pending release PR, failed or missing required checks, mismatched manifest/package/lock versions, absent release notes, an existing GitHub Release, or an existing tag. It creates a tag for the exact commit and a non-latest GitHub Release from its changelog section; it then reads both back. Publishing does not merge into `main` or demonstrate a production deployment.

Tag creation and release creation are separate operations. If any operation or readback fails, stop and inspect the tag, release and workflow log; do not retry blindly, move or delete the tag. The publisher does not automatically change Release Please's pending label, which can therefore remain on an already published PR; do not rely on that label as publication status. In one isolated rehearsal, a release was published without becoming latest and Release Please subsequently proposed the next version while the previous PR remained pending. Release Please also repeated a change in the generated notes, so review notes for duplicates before merging each proposal. The workflow accepted dispatch inputs despite an older default-branch file. This is evidence for that scenario, not a guarantee for every recovery or future version. Partial publication must still be inspected manually. Never use #83 or #90 for a rehearsal.

## Version automation

Historically, Release Please was active in CYNDY, and version `0.1.0` was published from the merged release PR on 2026-11-24. Check the workflow, PRs and tags before acting; this is a dated observation, not a guarantee of current state. The proposed preparation workflow runs its job only when repository variable `RELEASE_PREPARATION_ENABLED` is explicitly `true`; it is otherwise disabled. The old main workflow uses `RELEASE_PLEASE_ENABLED` instead. Cloudflare continues to deploy each merge to `main`; a GitHub Release is a separate version record, not a deployment gate.

The initial release is `0.1.0`, with `69391483460502edc68c2b5747b8f474ab65ac68` as the starting point for changelog history. Its tag points to release PR merge commit `c4a5ab1b0ad6aed32c87f66b19c93eb95da5b170`. The manifest records the published version, and no permanent `release-as` is configured, allowing Release Please to calculate later versions. Before 1.0, breaking changes are configured to bump the minor version; ordinary features also bump minor, and fixes bump patch.

For setup or recovery, the repository owner must create and install a GitHub App scoped to this repository, granting Contents, Issues, and Pull requests read and write as documented by Release Please. Set repository variable `RELEASE_PLEASE_CLIENT_ID` to the App's Client ID and repository secret `RELEASE_PLEASE_APP_PRIVATE_KEY` to its private key; never commit or share the key. The workflow mints an installation token and never falls back to `GITHUB_TOKEN`, because that token does not trigger the usual PR workflows. App creation, secret installation, activation, PR merge, tags and releases each require the appropriate owner authorization. Check that the generated PR receives the required CI and CodeQL checks before merging; do not weaken branch protection. Review changes to GitHub Actions settings separately if required.

The proposed workflow sets `skip-github-release: true`, preventing it from publishing GitHub Releases or tagging releases. Review the proposed version, notes and required checks before any separately authorized merge. Inspect existing release PRs and tags before activation or manual execution: in an earlier isolated fixture, an untagged merged release PR blocked subsequent release proposals until publication was enabled. The candidate publication mechanism is not activated and requires separate authorization; do not enable the old main workflow as a workaround. Avoid a permanent `release-as` override unless a separately reviewed release plan requires one.

In the isolated fixture, the initial PR was not created until a qualifying commit changed `app/` after the bootstrap SHA; the proposed version was `0.1.0`. After publishing that fixture release and removing `release-as`, a fix proposed `0.1.1`, a feature proposed `0.2.0`, and a breaking change proposed `0.3.0`; the synthetic lockfile was updated for `0.1.1`. CYNDY's initial release PR, checks and tag were verified separately; later version calculations in CYNDY remain unverified. Review the generated proposal before any publication. No npm package publication is configured.

## Before release

1. Run `cd app && npm test -- --run --no-file-parallelism`, `npm run build`, and `npm run test:e2e` with the installed Playwright Chromium path configured.
2. Check an installed Android instance: preserve an earlier count and note, update the app, verify the record, save a titled count, close and reopen in airplane mode.
3. Record the current production deployment and candidate commit before promotion. Confirm release and merge authorization separately.
4. Tell testers that the first load requires internet and that clearing site data or losing the device can permanently delete local settings and counts. V1 has no backup or sync.

## After deployment

1. Confirm Cloudflare Pages reports the intended deployment as successful and check `https://cyndy-app.pages.dev`.
2. On Android, repeat the update and offline checks using synthetic data. Confirm previously stored test records still appear; do not clear site data to force an update.
3. Record the deployment identifier, commit, checks and any outstanding issues. Cloudflare Web Analytics measures online navigation and performance, not all offline use.

## Rollback

1. Identify the previously successful Cloudflare Pages production deployment recorded before release. Follow the Pages dashboard's rollback or redeploy controls for that deployment; verify the exact target before confirming.
2. Check the deployment status, live site, existing synthetic records and offline launch again. Keep the release commit and diagnostic evidence for investigation.
3. A static deployment rollback does **not** restore deleted or cleared IndexedDB data. Before rollback, check that the prior app can read data written by the newer version; if that compatibility is unknown, stop and assess it rather than clearing device storage.

## Scope and remaining evidence

An isolated Chromium test of the candidate upgrade, rollback and re-upgrade preserved an older synthetic note and a newly titled count, including offline reopening. The previous version displayed both records; the title was visible again after re-upgrade. A physical Android incognito test also confirmed an existing note and a new titled count after upgrade and offline reload, as reported by the user. Physical Android rollback and the actual production deployment remain to be checked. The first release retains version `0.1.0`.
