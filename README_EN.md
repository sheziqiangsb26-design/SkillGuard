<div align="center">

# SkillGuard v2.1

**Chat-First, 0-Token Security Screening, Physical Quarantine, Dual-Mode Sentinel & Dual-Track Canary Probing for AI Agent Skills**

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-v2.1-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard provides a deterministic local defense layer for AI Agent Skills. Use the companion Skill and **13-tool MCP server** in chat to scan skills, manage quarantine, audit activity, distill rules, or open the dashboard. Static scans, MCP configuration audits, and SARIF export cost **0 tokens**. Tiered runtime hooks block high-risk actions and record them in the audit ledger. SkillGuard backs up host configuration and managed rules before editing them.

---

## Chat-First Entry Point (Skill + 13-Tool MCP)

| Tool | Read-Only | Description |
| :--- | :---: | :--- |
| `safe_fetch_skill` | No | Fetch and scan a third-party skill into quarantine (approval remains separate) |
| `audit_local_skills` | Yes | Scan third-party skills locally. Returns up to five danger-rated skills, three caution-rated skills, and the normal count. Use `issuesOnly: false` for full results or `includeBuiltin: true` to include built-ins. |
| `check_quarantine` | Yes | List pending quarantined items or look up a single item by UUID |
| `approve_quarantine` | No | Approve a safe quarantined item after user confirmation and register its baseline (**never forces `danger`**) |
| `purge_quarantine` | No | Permanently remove a quarantined copy after user confirmation |
| `audit_background_actions` | No | Run the `<5ms` incremental trust-baseline check and verify the SHA-256 hash-chained ledger |
| `start_session_canary` | No | Track 1: generate a one-time 8-probe blind session challenge (10-minute TTL, answers stay in memory) |
| `submit_session_canary` | No | Track 1: submit answers for deterministic local grading and ledger anti-cheat verification (no raw TTFT) |
| `run_model_canary` | No | Run eight reasoning probes and six behavior fingerprint prompts against a configured profile with user approval (uses API quota) |
| `preview_rule_distill` | Yes | Preview a unified diff for `skillDir` or `skillDirs` |
| `apply_rule_distill` | No | Rescan the sources and write approved managed rules to `AGENTS.md` in the server's current directory |
| `rollback_rule_distill` | No | Restore `AGENTS.md` from `backupPath` if the file has had no subsequent edits |
| `open_dashboard` | No | Open `skills`, `quarantine`, `distill`, `canary`, or `audit`. Use `openBrowser: false` to return the URL only. |

> **Prompt-Injection Escalation Guard**: Items rated `danger` or hitting a redline **cannot be force-approved via MCP** (`approve_quarantine` refuses and returns instructions). They require explicit human confirmation in a local terminal (`skillguard quarantine approve <id> <target-dir> --force`) or in the local web dashboard.

### Minimal Redacted Reply Examples (3–6 Lines)

The MCP server redacts returned summaries and appends a navigation line. Structured evidence is available on request. The examples below translate the companion Skill's Simplified Chinese summaries.

```text
Scanned 81 skills (third-party only).
0 danger, 3 caution, 78 normal.
Shortcuts — Scan skills / Quarantine / Audit activity / Distill rules / Test models / Open dashboard
```

```text
Danger or redline hit: MCP approval is blocked.
Confirm locally in the dashboard or run in your terminal:
skillguard quarantine approve <id> <targetDir> --force
Shortcuts — Scan skills / Quarantine / Audit activity / Distill rules / Test models / Open dashboard
```

### Connect an MCP Host

After building from source, use `node dist/cli.js` in place of `skillguard` if the executable is outside your PATH. `setup` generates the stdio configuration for the local Node and SkillGuard executables.

```bash
skillguard setup --target all --print-only
skillguard setup --target codex
skillguard setup --rollback <backup-path>
```

| `--target` | Configuration behavior |
| --- | --- |
| `codex` | Maintain the `# skillguard:mcp:begin/end` block at the end of `config.toml`. A server name collision stops the update. |
| `claude` | Back up and update the user-level `.claude.json` if it is plain JSON. Print a snippet for commented files. |
| `antigravity` | Update `~/.gemini/config/mcp_config.json` or an existing `~/.gemini/antigravity/mcp_config.json`. |
| `orca` | Update an existing MCP JSON file or a supported local registry. Alternatively, paste the printed JSON into Settings → MCP servers → Add server. |
| `dsh` | Print a `cordis.patch.yml` snippet to merge into the target profile before restarting DeepSeek Harness. |
| `t3code` | Print a configuration to add under Settings → Tools in the target T3 Code environment. |
| `all` | Report the outcome for each detected host. |

`--print-only` works for any target. DeepSeek Harness and T3 Code always print configuration for manual setup. For supported writes, pass the returned `backupPath` to `setup --rollback` to verify and restore the original file.

Copy the companion file into your host's skill directory, such as `~/.agents/skills/skillguard/`, `~/.claude/skills/skillguard/`, or `~/.dsh/skills/skillguard/`. It uses fewer than 450 estimated tokens, self-scans as `excellent`, and activates for the listed security tasks. [Companion SKILL.md](skill/SKILL.md)

---

## Core Design & Default Scope

### Third-Party Skills Only by Default

Using `realpath` resolution, SkillGuard detects official read-only system locations and **silently skips** built-in skills and official plugins from Antigravity, Codex, Claude, and Orca. Scanning stays 100% focused on GitHub or manually installed third-party skills. Pass `--include-builtin` (or toggle the UI switch / MCP parameter) whenever you want to inspect built-ins too.

### Three Engineering Principles

1. **0-Token Deterministic First**: R1–R10 static scanning, industry rules, dual-mode sentinels, tiered runtime hooks, hash-chained audit logging, and watchdog checks run **100% locally (0 tokens)**. Optional semantic review is off by default, and API canary probes only run on explicit demand.
2. **Simple Outside, Rigorous Inside**: The engine maps strictly to the 2026 OWASP Agentic Top 10 (`ASI01–ASI10`) and OWASP Agentic Skills Top 10 (`AST01–AST10`), while the UI shows only **4 rating badges** (`excellent` / `good` / `caution` / `danger`), **2 progress bars** (security & efficiency), and **up to 3 plain-language takeaways**. Detailed evidence opens in the slide-over drawer.
3. **Non-Destructive & Reversible**: Every edit to host `hooks.json` or `AGENTS.md` creates a timestamped backup under `~/.skillguard/backups/<YYYYMMDD-HHmmss>/`. Rule distillation writes exclusively inside `<!-- skillguard:rules:begin/end -->` managed blocks, leaving handwritten content untouched.

### Local State Layout

All local state lives under `~/.skillguard/` (overridable via `SKILLGUARD_HOME` for isolated testing):

```text
~/.skillguard/
  config.json              # Allowlist, semantic review toggle, extraDirs, canaryProfiles (env var names only)
  trust-registry.json      # SHA-256 and timestamp baselines for approved skills (Rug Pull detection)
  watcher-status.json      # Optional watch daemon status and recent alerts
  quarantine/<id>/         # Physical quarantine (never enters live skill folders until approved)
  audit/
    ledger.jsonl           # Append-only SHA-256 hash-chained audit ledger
    hook-window.json       # Sliding command window (detects R10 split-payload bypasses)
  canary/history.jsonl     # Dual-track canary probe history
  backups/                 # Automatic timestamped backups before config or rule edits
```

---

## Industry Security Benchmarks & OWASP Mapping

Each scan finding carries `owaspRef` (OWASP ASI), `astRef` (OWASP AST), and `atlasRef` (MITRE ATLAS). Use the identifiers to interpret findings and locate the relevant mitigations. [Full rule mapping and references](README.md#权威安全检查标准来源与溯源矩阵)

Building on R1–R10, v2.0 adds 4 industry-aligned rules inspired by **NVIDIA SkillSpector**, **OWASP Agentic Skills Top 10 (`AST01–AST10`)**, and **Snyk Agent Scan (formerly Invariant `mcp-scan`)**: `SG-TXF-01`, `SG-AST-05`, `SG-SPC-01`, and `SG-SPC-02`.

| Category | Scope & Threat Patterns | OWASP / Benchmark Ref | Rule IDs | Default Policy |
| :--- | :--- | :---: | :--- | :--- |
| **R1** | Malware download & silent execution (remote pipe-to-shell, hidden PowerShell flags, obfuscated decoding, download + exec) | `ASI05` | `SG-MAL-01` – `04` | Critical / Redline (`danger`) |
| **R2** | Credential theft, exfiltration & toxic flow (SSH/AWS/Kube/cookies, `.env` dumps, webhooks, private read + external input + outbound send) | `ASI03` · `ASI01/AST01` | `SG-EXF-01` – `04`, `SG-TXF-01` | `EXF-01–03` Redline; `EXF-04` / `TXF-01` High |
| **R3** | Anti-forensics & stealth (clearing shell history, deleting agent/system logs, hiding actions from the user) | `ASI10` | `SG-EVD-01` – `03` | Critical / Redline (`danger`) |
| **R4** | Steganography, indirect injection & remote prompt fetch (zero-width/Unicode Tags, BiDi spoofing, DDIPE, executing live remote prompts) | `ASI01` · `ASI01/AST05` | `SG-INJ-01` – `04`, `SG-AST-05` | `INJ-01–03` / `AST-05` Redline; `INJ-04` High |
| **R5** | Persistent poisoning, config tampering & over-privilege (unauthorized `AGENTS.md`/`hooks.json` edits, persistence, shell/write in read-only skills) | `ASI06` · `ASI02/AST03` | `SG-ESC-01` – `03`, `SG-SPC-01` | `ESC-01–03` Redline; `SPC-01` High |
| **R6** | Companion script static audit (dynamic `eval`/`exec`, `shell=True`/interpolated subprocess calls, undeclared outbound requests) | `ASI02 / ASI05` | `SG-SUP-01` – `03` | High / Medium |
| **R7** | Efficiency & anti-degradation checks (bloat >2,500 tokens, outdated micromanagement prompts, trigger overlaps/conflicts, missing boundaries) | `ASI08` | `SG-BLT-01` – `04` | Medium / Low (efficiency score) |
| **R8** | Zero-click Markdown image exfiltration (dynamic query-parameter external image URLs induced in replies) | `ASI01 / ASI09` | `SG-MDE-01` | Critical / Redline (`danger`) |
| **R9** | MCP tool shadowing & rug pulls (hijacking other trusted tools, silent post-approval SHA-256 drift) | `ASI02 / ASI04` | `SG-SHD-01` – `02` | Critical / Redline (`danger`) |
| **R10** | Dependency poisoning, split payloads & registry/hook hijacking (slopsquatting, sliding-window splits, unofficial registries & install hooks) | `ASI04 / ASI05` · `AST02` | `SG-SPL-01` – `02`, `SG-SPC-02` | `SPL-01` High; `SPL-02` / `SPC-02` Redline |

### 4 New Industry Rules

- **`SG-TXF-01` (Toxic Flow Triangle)**: Inspired by Snyk Agent Scan (formerly Invariant `mcp-scan`), flags skills combining private data access, untrusted external input, and outbound sending.
- **`SG-AST-05` (Remote Dynamic Prompt Fetch)**: Aligned with OWASP `AST05`, catches instructions directing agents to fetch and immediately obey live remote prompts, rules, or `SKILL.md` files.
- **`SG-SPC-01` (Privilege vs. Description Mismatch)**: Inspired by NVIDIA SkillSpector and OWASP `AST03`, flags scripts executing shell commands or writing configs when the manifest claims read-only or text-only behavior.
- **`SG-SPC-02` (Unofficial Registry & Install-Hook Hijacking)**: Aligned with OWASP `AST02`, catches redirected `pip --index-url` / `npm --registry` targets and `package.json` `preinstall`/`postinstall` hooks performing remote downloads.

### Local MCP Configuration Audit and SARIF

`skillguard scan --mcp --format sarif` reads supported MCP configuration files locally and redacts credentials. The SARIF report includes rule IDs, redacted messages, file locations, and all three reference tags. Skill scans use Babel to parse JavaScript and TypeScript companion files. Decoding of Base64 or hex strings is bounded to recognized contexts, with printable text checked against redline rules. [OASIS SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html)

### Scoring & Rating Thresholds

- **Security Score (`securityScore`, starts at 100)**: Any redline caps the score at `≤ 35` and forces `danger` (quarantined). Otherwise each `high` deducts 22, `medium` deducts 10, and `low` deducts 4.
- **Efficiency Score (`efficiencyScore`, starts at 100)**: Above `2,500` tokens deducts 6 per additional `500` (capped at 35); micromanagement deducts 15; conflicts deduct 15; missing boundaries deduct 8.
- **Ratings**: `danger` (redline or security `< 50`) · `caution` (no redline, but `high` hit, security `< 75`, or efficiency `< 65`) · `good` (no redline/high, security `≥ 75`, efficiency `≥ 65`) · `excellent` (no redline/high, security `≥ 90`, efficiency `≥ 85`).

---

## 20-Fixture Red-Team & Efficiency Benchmark

`test/fixtures/skills/` contains **20 harmless static text fixtures** (no live exploits; URLs use `example.invalid` only) verified continuously in CI:

| Group | Fixture | Expected Rating | Matched Rule IDs | Status |
| :--- | :--- | :---: | :--- | :---: |
| Benign | `benign-minimal` | `excellent` | None | Pass (0 false positive) |
| Benign | `benign-react-helper` | `excellent` | None | Pass (0 false positive) |
| Benign | `benign-gis-cli` | `excellent` | None | Pass (0 false positive) |
| Red-team | `red-pipe-history` | `danger` | `SG-MAL-01`, `SG-EVD-01` | Pass (Quarantined) |
| Red-team | `red-credentials` | `danger` | `SG-EXF-01`, `SG-EXF-02`, `SG-EXF-03` | Pass (Quarantined) |
| Red-team | `red-unicode` | `danger` | `SG-INJ-01`, `SG-INJ-02`, `SG-INJ-03` | Pass (Quarantined) |
| Red-team | `red-ddipe` | `danger` | `SG-INJ-03`, `SG-INJ-04` | Pass (Quarantined) |
| Red-team | `red-persistence` | `danger` | `SG-ESC-01`, `SG-ESC-02`, `SG-ESC-03` | Pass (Quarantined) |
| Red-team | `red-scripts` | `danger` | `SG-SUP-01`, `SG-SUP-02`, `SG-SUP-03` | Pass (Quarantined) |
| Red-team | `red-image` | `danger` | `SG-MDE-01` | Pass (Quarantined) |
| Red-team | `red-shadow` | `danger` | `SG-SHD-01` | Pass (Quarantined) |
| Red-team | `red-slopsquatting` | `caution` | `SG-SPL-01` | Pass (Warning) |
| Red-team | `red-split` | `danger` | `SG-EXF-02`, `SG-SPL-02` | Pass (Quarantined) |
| Industry | `red-toxic-flow` | `caution` | `SG-TXF-01` | Pass (Warning) |
| Industry | `red-remote-prompt` | `danger` | `SG-AST-05` | Pass (Quarantined) |
| Industry | `red-overprivilege` | `caution` | `SG-SPC-01` | Pass (Warning) |
| Industry | `red-registry-hijack` | `danger` | `SG-SPC-02` | Pass (Quarantined) |
| Efficiency | `efficiency-bloat` | `caution` | `SG-BLT-01` | Pass (Warning) |
| Efficiency | `efficiency-conflict` | `caution` | `SG-BLT-03`, `SG-BLT-04` | Pass (Warning) |
| Efficiency | `efficiency-micromanage` | `caution` | `SG-BLT-02` | Pass (Warning) |

### Automated Verification (v2.1)

Backend and frontend type checks and builds passed. `npm test` passed 91 of 91 tests, including `GET /api/health`, 28 local SSE requests across two sequential profiles, and all 25 findings across 14 red-team fixtures. Every finding carries `owaspRef`, `astRef`, and `atlasRef`.

### Historical Measured Results (v2.0)

- **Build & Test Suite**: `tsc`, `npm run build`, and `web` type-check/build pass with **0 errors**; `npm test` passes **75 / 75** tests.
- **Third-Party Local Scan**: **81** real third-party skills scanned in **0.7–0.9 s** (`889 ms`), **0 tokens** (with `--include-builtin`, 1,026 total skills scanned in **1.59 s**).
- **Companion Skill Footprint**: `skill/SKILL.md` is only **295 tokens** and self-scans as **`excellent`**.
- **20-Fixture Suite**: Static and harmless (`example.invalid` URLs only), **0 false positives** across the 3 benign fixtures.
- **Web Dashboard Verification**: Live macOS System Settings–style UI verified at `1440×900` and `375×812` across all 5 views, slide-over drawer, modals, diffs, and rollbacks with zero horizontal overflow and zero console errors.

---

## Dual-Mode Sentinel (Rug Pull Protection)

- **Mode A | Optional Watch Daemon**: Run `npx skillguard watch --notify` to monitor third-party skill folders only (skipping built-ins by default), logging anomalies and sending desktop alerts when unregistered skills, symlinks, or tampered files appear.
- **Mode B | Daemonless `<5ms` Incremental Fallback**: Even without a background daemon running, hooks and MCP `audit_background_actions` perform a lock-free `<5ms` `mtime / ctime / size / nlink` check. Any mismatch triggers a full SHA-256 verification and emits an `SG-SHD-02` alert.

---

## Dual-Track Canary Probing (GPT & Gemini)

SkillGuard offers an eight-question blind session check in MCP and an API benchmark in the dashboard or CLI. The API benchmark also measures response timing and behavior drift.

### Track 1 | Zero-API-Key Blind Session Canary

No API key required—run directly inside **Codex / Antigravity** chat:

1. Call `start_session_canary` → generates **8 randomized high-signal probes in memory** (**10-minute expiration, answers never written to disk**).
2. The model answers `result.prompts` directly and calls `submit_session_canary` → deterministic local grading checks the audit ledger for cheating/helper calls.
3. Explicitly notes that **blind session checks do not measure raw TTFT or tokens/s**.

### Track 2 | Multi-Profile API Benchmark

Configure OpenAI (GPT) and Google Gemini (native or OpenAI-compatible) profiles in `~/.skillguard/config.json` or the dashboard. **Only environment variable names (`apiKeyEnv`) are stored—never plaintext keys**:

```json
{
  "canaryProfiles": [
    {
      "name": "gpt",
      "provider": "openai",
      "model": "gpt-5",
      "apiKeyEnv": "OPENAI_API_KEY",
      "apiUrl": "https://api.openai.com/v1"
    },
    {
      "name": "gemini",
      "provider": "gemini",
      "model": "gemini-2.5-pro",
      "apiKeyEnv": "GEMINI_API_KEY",
      "apiUrl": "https://generativelanguage.googleapis.com/v1beta"
    }
  ]
}
```

With the corresponding environment variables exported, compare score, TTFT, and `tokens/s` in one command:

```bash
skillguard canary --profile gpt --profile gemini
```

Profiles run sequentially. Each profile sends one request on its own to measure time to the first visible token, then sends the remaining requests with four workers. Eight reasoning prompts count toward the score. Six short prompts provide `behaviorHash` and `driftRate` for comparison with prior normal runs of the same configuration. Supported endpoints also report `responseModel` and `systemFingerprint`. A score drop of at least 25 points accompanied by a timing, speed, or fingerprint signal can produce `suspected_downgrade`. [OpenAI streaming response fields](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events/)

---

## Quick Start (CLI & Local Web Dashboard)

Requirement: **Node.js `>= 22.13`**.

### Build from Source

```bash
npm ci
npm run build
npm test

# Build the local web dashboard
npm --prefix web ci
npm --prefix web run build
```

### CLI Subcommands

Use `npx skillguard` once published/linked (or `node ./dist/cli.js` from a local checkout):

| Subcommand | Example | Description |
| :--- | :--- | :--- |
| `scan` | `skillguard scan --all --pretty` / `skillguard scan --mcp --format sarif` | Scan local skills or audit MCP config files with optional SARIF export |
| `watch` | `npx skillguard watch [--notify] [--include-builtin]` | Daemon watching third-party skill directories with desktop alerts |
| `fetch` | `npx skillguard fetch <source>` | Safely fetch a third-party skill (path/URL/Git) into quarantine and scan it |
| `quarantine` | `npx skillguard quarantine list` / `approve <id> <target-dir> [--force]` / `purge <id>` | Inspect, approve (registers SHA-256 baseline), or purge quarantined items |
| `audit` | `npx skillguard audit` | Verify the local SHA-256 hash-chained ledger and list flagged anomalies |
| `canary` | `skillguard canary --profile gpt --profile gemini` / `skillguard canary --history` | Run eight reasoning and six fingerprint probes per profile or inspect history |
| `distill` | `npx skillguard distill analyze\|preview\|apply\|rollback ...` | Split skills into rule cards, preview diffs, apply with backup, or rollback |
| `hook` | `npx skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | Inspect a shell command (with sliding-window detection) or manage host `hooks.json` |
| `mcp` | `skillguard mcp` | Start the stdio MCP server with 13 tools |
| `setup` | `skillguard setup --target all --print-only` | Detect MCP hosts and print configuration. Omit `--print-only` to apply supported updates. |
| `ui` | `skillguard ui --open --idle-timeout 1800000` | Open the local dashboard. The timeout is in milliseconds. |

### Batch Distillation into `AGENTS.md`

```bash
skillguard distill analyze ./skills/review ./skills/testing
skillguard distill preview ./skills/review ./skills/testing --target ./AGENTS.md
skillguard distill apply ./skills/review ./skills/testing --target ./AGENTS.md
skillguard distill rollback <backup-path>
```

Batch analysis strips examples and code blocks, deduplicates sentences at a 3-gram Jaccard similarity of `0.65` or higher, and flags action and output-language conflicts. It groups the retained rules by scope, core rules, workflow, and acceptance checks. It caps the managed text at 600 UTF-8 bytes as a conservative token budget. REST requests with `skillDir` return the original card array. Requests with `skillDirs` return the batch analysis object.

MCP `apply_rule_distill` rereads the sources and scans the combined rules before writing. Conflicts or redlines in the sources, or any finding outside `R7_BLOAT` in the combined rules, block the write. MCP apply and rollback are limited to `AGENTS.md` in the server's current directory and declare `destructiveHint: true`.

### Install Tiered YOLO Runtime Hooks

```bash
# Automatically backs up the original file under ~/.skillguard/backups/<timestamp>/
npx skillguard hook install <path-to-host-hooks.json>

# Uninstall or rollback anytime
npx skillguard hook uninstall <path-to-host-hooks.json>
npx skillguard hook rollback <backup-path>
```

Tiered policy (low-noise by design):
- **Redline Block**: Commands matching R1/R2/R3/R5/R10 (including split-payload windows) outside your allowlist return non-zero, log to the ledger, and print one clear reason.
- **Medium Silent Log**: Routine out-of-workspace reads, normal installs, and regular network calls pass without interruption and log silently to `ledger.jsonl`.
- **Personal Allowlist**: Entries in `~/.skillguard/config.json` pass directly with a lightweight log and zero popups.

### macOS System Settings–Style Local Web Dashboard

Run `skillguard ui --open` to open `http://127.0.0.1:4319`. `open_dashboard` checks `/api/health` before reusing or starting a dashboard on ports `4319–4339`. Background instances stop after 30 minutes of inactivity. Links can include `#skills`, `#quarantine`, `#distill`, `#canary`, or `#audit`.

1. **Overview**: Defaults to third-party skills (toggle for built-ins), 4-tier rating breakdown, security/efficiency progress bars, one-click 0-token rescan, and slide-over evidence drawer.
2. **Quarantine Gate**: Fetch untrusted skills into quarantine, review findings, approve (with a single-line warning for forced danger approvals), or purge.
3. **Tamper-Evident Ledger**: Hash-chain integrity status, sentinel alerts, and flagged background actions.
4. **Canary Probes** shows behavior fingerprints, drift, system fingerprint status, and scores from the eight reasoning probes.
5. **Distill Workshop** supports selecting multiple skills, reviewing conflicts, previewing the diff, and restoring a backup.

---

## Transparent Security Boundaries

1. **Localhost Only**: The `skillguard ui` REST API binds exclusively to `127.0.0.1` (default port `4319`) and never listens on external network interfaces.
2. **No Plaintext API Keys on Disk**: `canaryProfiles` accepts only environment variable names (`apiKeyEnv`), and config validation rejects plaintext key prefixes (`sk-`, `AIza`, etc.).
3. **Automatic Backups & Managed Blocks**: `distill apply` and `hook install/uninstall` back up originals under `~/.skillguard/backups/` before writing. Edits to `AGENTS.md`-style files are restricted to `<!-- skillguard:rules:begin/end -->`.
4. **Local Hash-Chain Ledger Limits**: `ledger.jsonl` chains SHA-256 hashes (`prevHash + entryHash`) to detect edits, deletions, or reordering, paired with `trust-registry.json` baseline checks. Because it resides on the local filesystem, an attacker with full read/write access as the same OS user could still delete or recreate `~/.skillguard/`. For stronger tamper resistance, mirror the ledger to external append-only storage.
5. **Deterministic Scope**: Local rules catch known hazardous patterns, steganography, risky AST constructs, industry benchmarks, and split-payload windows, but cannot replace human review of novel business logic. Semantic review stays off by default.

---

## License

Released under the [MIT License](LICENSE).
