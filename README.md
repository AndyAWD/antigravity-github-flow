# antigravity-github-flow

English | [繁體中文](README.zh-TW.md)

An Antigravity plugin for Google Antigravity (AGY), providing a streamlined, agile, and automated GitHub Flow pipeline.

Comprehensive support across the three core platforms of Google Antigravity: Antigravity Command-Line Interface (CLI) (`agy`), Antigravity Integrated Development Environment (IDE), and Antigravity 2.0 Desktop Application.

This plugin automatically produces precise Git commits following the Conventional Commits v1.0.0 specification, centered around a single `main` branch, orchestrating branch creation, Pull Request (PR) publication, bilingual GitHub Release notes, and automated bilingual documentation generation via a built-in zero-dependency Model Context Protocol (MCP) server. It also supports building a self-contained Remote Agents documentation spec skill (`github-flow-docs-spec`) from the same single source of truth.

## Installation

Install the plugin globally using the Antigravity Command-Line Interface (CLI):

```bash
agy plugin install https://github.com/AndyAWD/antigravity-github-flow
```

## Key Features

1. **Built-in Zero-Dependency MCP Server (`antigravity-github-flow_git`)**: Bundles 14 structured Git and GitHub CLI (`gh`) tools over stdio JSON-RPC 2.0 (`Node.js >= 18`, no `npm install` required) with default lazy loading and one-time server approval (`mcp(antigravity-github-flow_git/*)`).
2. **Optional Flash-Tier Specialist Agent (`git-runner`)**: Switchable via `/agents` or `agy --agent git-runner` (`mainAgent: true`, `model: flash`, `inheritMcp: true`) for fast, token-saving Git workflows.
3. **Live Step Checklist (`update_steps`)**: Multi-step workflows display real-time progress (`N/M steps`) in CLI and App UI, with automatic fallback for older environments.
4. **Strict Conventional Commits & Exclusive Index Commits**: Splits unrelated changes into discrete commits, preserves unrelated staged files via `git commit --only`, and attaches AI generator attribution (`Generated-by`).
5. **Streamlined Single-Trunk Model & Safe Sync**: Centered around `main`, with non-current branch background fast-forwarding and diagnostic decision trees.
6. **Standardized Bilingual Docs, Releases & Remote Agents Spec Skill**: Integrated multi-language PR templates, bilingual GitHub Release changelogs, automated bilingual README synchronization, and a self-contained Remote Agents skill builder (`npm run build:remote-skill` → `dist/github-flow-docs-spec/`, 12 files, zero local MCP server dependency) with a single dual-mode `validate-docs.js` script supporting `preflight` checks for the official GitHub plugin, dual-track fallback, and GraphQL `HTTP 403` REST fallback—ready for **Plugins > Skills > `+` (Add Skill)** upload or copying into `.agents/skills/github-flow-docs-spec/`.

## Plugin Management

• List installed plugins:

  ```bash
  agy plugin list
  ```

• Enable this plugin:

  ```bash
  agy plugin enable antigravity-github-flow
  ```

• Disable this plugin:

  ```bash
  agy plugin disable antigravity-github-flow
  ```

• Uninstall this plugin:

  ```bash
  agy plugin uninstall antigravity-github-flow
  ```

## Directory Structure

```text
antigravity-github-flow/
├── .github/
│   └── PULL_REQUEST_TEMPLATE.md
├── agents/
│   └── git-runner.md
├── assets/
│   └── logo.svg
├── mcp_config.json
├── plugin.json
├── package.json
├── LICENSE
├── README.md
├── README.zh-TW.md
├── remote-skill/
│   └── github-flow-docs-spec/
│       ├── SKILL.md
│       ├── references/
│       │   ├── github-plugin-bridge.md
│       │   ├── pr-spec.md
│       │   ├── readme-spec.md
│       │   └── release-spec.md
│       └── scripts/
│           └── validate-docs.js
├── scripts/
│   ├── build-remote-skill.mjs
│   ├── mcp/
│   │   ├── gh-tools.mjs
│   │   ├── git-exec.mjs
│   │   ├── git-tools.mjs
│   │   └── server.mjs
│   └── shared/
│       └── docs-validators.mjs
├── templates/
│   ├── README.template.md
│   ├── README.zh-TW.template.md
│   ├── RELEASE.template.md
│   ├── PULL_REQUEST_TEMPLATE.md
│   ├── PULL_REQUEST_TEMPLATE.en.md
│   └── PULL_REQUEST_TEMPLATE.bilingual.md
├── tests/
│   ├── mcp-server.test.mjs
│   ├── remote-skill.test.mjs
│   └── skills-guardrails.test.mjs
└── skills/
    ├── github-flow-auto-next/
    ├── github-flow-commit/
    ├── github-flow-fetch/
    ├── github-flow-github-pr/
    ├── github-flow-github-release/
    ├── github-flow-init/
    ├── github-flow-merge/
    ├── github-flow-pull/
    ├── github-flow-push/
    ├── github-flow-sync-readme/
    ├── github-flow-tag/
    └── github-flow-version/
```

## Commands and Skills

Once installed, trigger capabilities using natural language prompts or dedicated slash commands:

### 1. Auto Navigation (Auto Next)

```text
/github-flow-auto-next
```

- **When to Use**: When unsure of the next step, or wishing to automate the GitHub Flow progression.
- **How It Works**:
  1. Executes `git_fetch` and `git_repo_status` upfront in one read-only exploration phase.
  2. Guards repository bootstrapping (init and initial commit), in-progress conflict/operation recovery, detached HEAD, missing default branch, and merged-branch cleanup in priority order.
  3. Routes working tree changes and remote sync to `/github-flow-commit`, `/github-flow-pull`, or `/github-flow-push` while avoiding empty-branch pushes and untracked-file loops.
  4. Interactively advances PRs (guarding new commits added after a merged PR), merges, tags, and missing GitHub Releases while tracking progress via `update_steps`.

### 2. Conventional Commits (Commit)

```text
/github-flow-commit
```

- **When to Use**: When changes are ready to be committed to version history.
- **How It Works**:
  1. Runs `git_repo_status`, `git_inspect_untracked`, and `git_analyze_changes` in parallel, inspects untracked files, and outputs a clickable Markdown table.
  2. Consolidates main-branch choice, untracked file multi-select, and unselected file disposition into one `ask_question` prompt.
  3. Runs `git_branch_guard` and executes exclusive grouped commits via `git_commit` with `Generated-by` trailer without clobbering unrelated staged changes.

### 3. Branch Merge (Merge)

```text
/github-flow-merge
```

- **When to Use**: When a feature or bugfix branch is complete and ready to merge into `main`.
- **How It Works**:
  1. Checks clean status and remote sync via `git_repo_status` and `git_fetch`.
  2. Asks user preference between opening a GitHub PR or merging locally.
  3. For local merge, executes `git_merge` (`--no-ff`) and optionally cleans up local/remote branches.

### 4. Open Pull Request (GitHub PR)

```text
/github-flow-github-pr
```

- **When to Use**: When submitting a pull request to `main` for code review.
- **How It Works**:
  1. Verifies non-main branch, remote push state, `gh_pr` auth status, and detects whether version manifests have been bumped/synced on the branch.
  2. Merges optional SemVer version bump selection and PR language preference (Traditional Chinese, English, or Bilingual) into one `ask_question` prompt.
  3. Commits any selected version bump via `git_commit`, pushes the branch, extracts commit diffs (no emojis), and publishes or updates via `gh_pr(action: "create" / "edit")`.

### 5. Remote Push (Push)

```text
/github-flow-push
```

- **When to Use**: When pushing local commits and tags to remote repository.
- **How It Works**:
  1. Checks working tree and remote state via `git_repo_status` and `git_fetch`.
  2. Calls `git_push` with upstream tracking and `--follow-tags` after behind-check.

### 6. Remote Fetch (Fetch)

```text
/github-flow-fetch
```

- **When to Use**: When fetching latest remote refs and fast-forwarding non-current local branches.
- **How It Works**:
  1. Calls `git_fetch` (`git fetch --all --prune --tags`).
  2. Safely fast-forwards all non-current local branches and skips diverged branches.

### 7. Remote Pull (Pull)

```text
/github-flow-pull
```

- **When to Use**: When synchronizing remote commits into current working branch.
- **How It Works**:
  1. Runs `git_fetch` and `git_pull_status` upfront.
  2. Calls `git_pull(mode: "ff-only")` when clean, or presents an `ask_question` decision menu for dirty, diverged, or conflicted states.

### 8. Semantic Version Bump (Version)

```text
/github-flow-version
```

- **When to Use**: When bumping and synchronizing project version numbers on the current branch before opening a PR or tagging.
- **How It Works**:
  1. Scans all version manifests (`package.json`, `plugin.json`, `build.gradle`, `pyproject.toml`, `Cargo.toml`, etc.) and analyzes commit history per SemVer 2.0.0.
  2. Offers candidate SemVer versions via `ask_question` when no explicit version is provided or when manifest versions are out of sync.
  3. Updates all detected version manifests symmetrically and commits exclusively via `git_commit`.
- **Parameters / Examples** (optional):
```text
/github-flow-version [vX.Y.Z]
```

### 9. Version Tag (Tag)

```text
/github-flow-tag
```

- **When to Use**: When tagging a released commit on `main`.
- **How It Works**:
  1. Verifies clean `main`/`master` branch via `git_repo_status` and `git_fetch`.
  2. Lists untagged commits via `git_tag(action: "list-untagged")` and derives SemVer tag.
  3. Creates annotated `vX.Y.Z` tag via `git_tag(action: "create")` and pushes with `git_push`.
- **Parameters / Examples** (optional):
```text
/github-flow-tag [vX.Y.Z]
```

### 10. GitHub Release (Release Notes)

```text
/github-flow-github-release
```

- **When to Use**: When creating an official release on GitHub.
- **How It Works**:
  1. Resolves previous tag safely (using `HEAD^` when `HEAD` is already tagged) via `git_repo_status`, and inspects existing releases via `gh_release(action: "view" / "list")`.
  2. Categorizes changes by commit type and produces standardized bilingual changelog (no emojis) matching `templates/RELEASE.template.md` with compare link.
  3. Publishes or updates via `gh_release(action: "create" / "edit")` with automatic MCP-level format validation.

### 11. Scaffolding Init (Init)

```text
/github-flow-init
```

- **When to Use**: When scaffolding GitHub Flow single-trunk structure for a new repository.
- **How It Works**:
  1. Inspects repository state via `git_repo_status`.
  2. Initializes repository and sets `main` branch via `git_init`, then creates initial commit via `git_commit` if empty.

### 12. Bilingual Documentation Sync (Sync Readme)

```text
/github-flow-sync-readme
```

- **When to Use**: When creating, updating, or refactoring bilingual README files.
- **How It Works**:
  1. Inspects workspace manifests, `agents/`, `assets/`, `mcp_config.json`, `scripts/mcp/`, `hooks.json`, `rules/`, `templates/`, and `skills/`.
  2. Automatically identifies execution mode (Create, Update, or Refactor).
  3. Synchronizes symmetric `README.md` (English) and `README.zh-TW.md` (Traditional Chinese).

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.
