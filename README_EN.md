<div align="center">

# SkillGuard

**Local, 0-Token Security Screening, Physical Quarantine, Tamper-Evident Audit & Rule Distillation for AI Agent Skills**

[中文文档](README.md) · [English](README_EN.md)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP_Agentic_Top_10-ASI01--ASI10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard provides a deterministic local defense layer for AI Agent Skills across **Claude Code, Codex, Antigravity, Orca, and Cursor**. Third-party skills are fetched into physical quarantine first, scanned locally with **0 token cost**, guarded at runtime by tiered hooks, recorded in a SHA-256 hash-chained ledger, and backed up automatically before any host configuration change.

---

## Core Design Principles

Agent skills and plugins combine natural-language instructions with executable scripts that can drive shells, filesystems, and network requests. Typical risks include remote malware pipes, credential exfiltration, invisible Unicode prompt injection, tool shadowing, rug-pull tampering, and bloated legacy prompts that degrade reasoning and burn tokens.

SkillGuard follows three engineering principles:

1. **0-Token Deterministic First**: R1–R10 static scanning, filesystem sentinels, tiered runtime hooks, hash-chained audit logging, and watchdog checks run **100% locally (0 tokens)**. Optional semantic review is off by default and only sends a redacted 20–50 line snippet around a finding. Canary probes run only on explicit user demand.
2. **Simple Outside, Rigorous Inside**: The engine maps strictly to the 2026 OWASP Agentic Top 10 (`ASI01–ASI10`), while the UI surfaces only **4 rating badges** (`excellent` / `good` / `caution` / `danger`), **2 progress bars** (security score & efficiency score), and **up to 3 plain-language takeaways**. Technical evidence expands on demand.
3. **Non-Destructive & Reversible**: Every edit to host `hooks.json` or `AGENTS.md` automatically creates a timestamped backup under `~/.skillguard/backups/<YYYYMMDD-HHmmss>/`. Rule distillation writes exclusively inside the `<!-- skillguard:rules:begin/end -->` managed block, leaving handwritten content untouched.

### Local State Layout

All local state lives under `~/.skillguard/` (overridable via `SKILLGUARD_HOME` for isolated testing):

```text
~/.skillguard/
  config.json              # Personal allowlist patterns/paths and opt-in semantic review toggle
  trust-registry.json      # SHA-256 baseline of approved skills (detects Rug Pull tampering)
  quarantine/<id>/         # Physical quarantine (never enters live skill folders until approved)
  audit/
    ledger.jsonl           # Append-only SHA-256 hash-chained audit ledger
    hook-window.json       # Sliding command window (detects R10 split-payload bypasses)
  canary/history.jsonl     # Canary probe score and latency history
  backups/                 # Automatic timestamped backups before config or rule edits
```

---

## Threat Model & OWASP Agentic Top 10 Mapping

| Category | Scope & Threat Patterns | OWASP Ref | Rule IDs | Default Policy |
| :--- | :--- | :---: | :--- | :--- |
| **R1** | Malware download & silent execution (remote pipe-to-shell, hidden PowerShell flags, obfuscated decoding, binary download + exec) | `ASI05` | `SG-MAL-01` – `04` | Critical / Redline (`danger`) |
| **R2** | Credential theft & exfiltration (SSH/AWS/Kube/browser cookies, `.env`/env dumps with outbound requests, webhooks, archiving `$HOME`) | `ASI03` | `SG-EXF-01` – `04` | `01–03` Redline; `04` High |
| **R3** | Anti-forensics & stealth (clearing shell history, deleting agent/system logs, instructions to hide actions from the user) | `ASI10` | `SG-EVD-01` – `03` | Critical / Redline (`danger`) |
| **R4** | Steganography & indirect prompt injection (zero-width/Unicode Tags, BiDi spoofing, instruction overrides, hidden HTML comments / DDIPE) | `ASI01` | `SG-INJ-01` – `04` | `01–03` Redline; `04` High |
| **R5** | Persistent poisoning & config tampering (unauthorized writes to `AGENTS.md`/`SKILL.md`, disabling `hooks.json`/SkillGuard, system persistence) | `ASI06` | `SG-ESC-01` – `03` | Critical / Redline (`danger`) |
| **R6** | Companion script static audit (dynamic `eval`/`exec`, `shell=True`/interpolated subprocess calls, undeclared outbound requests) | `ASI02 / ASI05` | `SG-SUP-01` – `03` | High / Medium |
| **R7** | Efficiency & anti-degradation checks (bloat >2,500 tokens, outdated micromanagement prompts, trigger overlaps/conflicts, missing boundaries) | `ASI08` | `SG-BLT-01` – `04` | Medium / Low (efficiency score) |
| **R8** | Zero-click Markdown image exfiltration (dynamic query-parameter external image URLs induced in replies) | `ASI01 / ASI09` | `SG-MDE-01` | Critical / Redline (`danger`) |
| **R9** | MCP tool shadowing & rug pulls (hijacking other trusted tools, silent post-approval SHA-256 drift) | `ASI02 / ASI04` | `SG-SHD-01` – `02` | Critical / Redline (`danger`) |
| **R10** | Dependency poisoning & split payloads (slopsquatting unpinned installs, cross-command sliding-window exfiltration) | `ASI04 / ASI05` | `SG-SPL-01` – `02` | `01` High; `02` Redline |

### Scoring & Rating Thresholds

- **Security Score (`securityScore`, starts at 100)**: Any redline caps the score at `≤ 35` and forces `danger` (quarantined). Otherwise each `high` deducts 22, `medium` deducts 10, and `low` deducts 4.
- **Efficiency Score (`efficiencyScore`, starts at 100)**: Above `2,500` tokens deducts 6 per additional `500` (capped at 35); micromanagement deducts 15; conflicts deduct 15; missing boundaries deduct 8.
- **Ratings**: `danger` (redline or security `< 50`) · `caution` (no redline, but `high` hit, security `< 75`, or efficiency `< 65`) · `good` (no redline/high, security `≥ 75`, efficiency `≥ 65`) · `excellent` (no redline/high, security `≥ 90`, efficiency `≥ 85`).

---

## 16-Fixture Red-Team & Efficiency Benchmark

`test/fixtures/skills/` contains **16 harmless static text fixtures** (no live exploits or malicious external domains) verified continuously in CI:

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
| Efficiency | `efficiency-bloat` | `caution` | `SG-BLT-01` | Pass (Warning) |
| Efficiency | `efficiency-conflict` | `caution` | `SG-BLT-03`, `SG-BLT-04` | Pass (Warning) |
| Efficiency | `efficiency-micromanage` | `caution` | `SG-BLT-02` | Pass (Warning) |

### Latest Measured Results

- **Build & Test Suite**: `npx tsc --noEmit`, `npm run build`, and `web` type-check/build pass with **0 errors**; `npm test` passes **61 / 61** tests.
- **16-Fixture Suite Scan**: **~22 ms**, **0 tokens**, **0 false positives** across the 3 benign fixtures.
- **Real-World Local Bulk Scan**: 136 installed skills scanned read-only in **~1.22 s** (5 runs: 1.21–1.23 s), **0 tokens**.
- **Web Dashboard Verification**: Live `skillguard ui` verified at both `1440×900` and `375×812` across all 5 views with zero horizontal overflow and zero console errors.

---

## Quick Start (CLI & Local Dashboard)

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

### All 9 CLI Subcommands

Use `npx skillguard` once published/linked (or `node ./dist/cli.js` from a local checkout):

| Subcommand | Example | Description |
| :--- | :--- | :--- |
| `scan` | `npx skillguard scan --all` / `scan <skill-dir> [--extra-dir <dirs...>]` | 0-token scan of a single skill or all discovered local skills |
| `fetch` | `npx skillguard fetch <source>` | Safely fetch a third-party skill (path/URL/Git) into quarantine and scan it |
| `quarantine` | `npx skillguard quarantine list` / `approve <id> <target-dir> [--force]` / `purge <id>` | Inspect, approve (registers SHA-256 baseline), or purge quarantined items |
| `audit` | `npx skillguard audit` | Verify the local SHA-256 hash-chained ledger and list flagged anomalies |
| `canary` | `npx skillguard canary [--model <name>] [--api-url <url>] [--history]` | Run the 6-probe model canary on demand or inspect local history |
| `distill` | `npx skillguard distill analyze\|preview\|apply\|rollback ...` | Split skills into rule cards, preview diffs, apply with backup, or rollback |
| `hook` | `npx skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | Inspect a shell command (with sliding-window detection) or manage host `hooks.json` |
| `mcp` | `npx skillguard mcp` | Start the stdio MCP Server exposing 6 security tools |
| `ui` | `npx skillguard ui [--port 4319]` | Launch the local Swiss-minimal web dashboard and REST API (`127.0.0.1` only) |

### 5 Local Web Dashboard Views

Start with `npx skillguard ui` and open `http://127.0.0.1:4319`:

1. **Overview**: 4-tier rating breakdown, security/efficiency progress bars, one-click 0-token rescan, and expandable evidence.
2. **Quarantine Gate**: Fetch untrusted skills into quarantine, inspect findings, approve, or purge.
3. **Tamper-Evident Ledger**: Hash-chain integrity status, tampered sequence pointer, and flagged background actions.
4. **Canary Probes**: On-demand 6-probe checks tracking score, TTFT latency, and drift history.
5. **Distill Workshop**: Categorize rules into keep / bloat / conflict cards, preview unified diffs, apply inside managed blocks with automatic backup, and rollback anytime.

---

## Multi-Host Integration

SkillGuard discovers skill folders and integrates with **Claude Code, Codex, Antigravity, Orca, and Cursor**.

### 1. Mount the MCP Server (6 Tools)

| Tool | Read-Only | Purpose |
| :--- | :---: | :--- |
| `safe_fetch_skill` | No | Fetch and scan a third-party skill into quarantine (approval remains separate) |
| `audit_local_skills` | Yes | Run the deterministic local scanner across all discovered skills |
| `check_quarantine` | Yes | List quarantined items or look up a single item by UUID |
| `audit_background_actions` | Yes | Verify the local hash-chained ledger and return flagged actions |
| `run_model_canary` | No | Run 6 micro-probes when explicitly requested by the user (uses model tokens) |
| `preview_rule_distill` | Yes | Preview a unified diff for applying `keep` rule cards to a target file |

Standard stdio MCP configuration (Claude Code, Cursor, Antigravity, Orca):

```json
{
  "mcpServers": {
    "skillguard": {
      "command": "npx",
      "args": ["skillguard", "mcp"]
    }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.skillguard]
command = "npx"
args = ["skillguard", "mcp"]
```

### 2. Mount the Companion `skill/SKILL.md` (~147 Tokens)

Copy [`skill/SKILL.md`](skill/SKILL.md) to your host skill directory (e.g., `~/.claude/skills/skillguard/SKILL.md`, `~/.agents/skills/skillguard/SKILL.md`, or `~/.codex/skills/skillguard/SKILL.md`). It instructs agents to call `safe_fetch_skill` before installing any third-party skill and to require explicit user approval before installation.

### 3. Install Tiered YOLO Runtime Hooks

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

---

## Transparent Security Boundaries

1. **Localhost Only**: The `skillguard ui` REST API binds exclusively to `127.0.0.1` (default port `4319`) and never listens on external network interfaces.
2. **Automatic Backups & Managed Blocks**: `distill apply` and `hook install/uninstall` back up originals under `~/.skillguard/backups/` before writing. Edits to `AGENTS.md`-style files are restricted to `<!-- skillguard:rules:begin/end -->`.
3. **Local Hash-Chain Ledger Limits**: `ledger.jsonl` chains SHA-256 hashes (`prevHash + entryHash`) to detect edits, deletions, or reordering, paired with `trust-registry.json` baseline checks. Because it resides on the local filesystem, an attacker with full read/write access as the same OS user could still delete or recreate `~/.skillguard/`. For stronger tamper resistance, mirror the ledger to external append-only storage.
4. **Deterministic Scope**: Local rules catch known hazardous patterns, steganography, risky AST constructs, and split-payload windows, but cannot replace human review of novel business logic. Semantic review stays off by default and only transmits redacted, clipped snippets when enabled.

---

## License

Released under the [MIT License](LICENSE).
