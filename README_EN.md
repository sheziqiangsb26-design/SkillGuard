<div align="center">

# SkillGuard v1.0

**Chat-First, 0-Token Security Screening, Physical Quarantine, Dual-Mode Sentinel & Unified Canary Probing for AI Agent Skills**

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-1.0.0-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard provides deterministic local protection before installing and while running third-party Agent Skills. Through its dual-layer companion `skill/` bundle and **13-tool MCP server**, you can quarantine-scan packages, distill bloated rules, audit ledger integrity, probe model degradation, and open a portable desktop window directly from chat. Static scanning, MCP config audits, and `SARIF 2.1.0` exports cost **0 tokens**.

---

## Six Proactive Guard Scenarios

The companion skill bundle (main entry [skill/SKILL.md](skill/SKILL.md) strictly `< 380` estimated tokens, on-demand guide [skill/references/playbooks.md](skill/references/playbooks.md)) activates only for these security workflows and **explicitly excludes routine `git clone` of application code and normal `npm`/`pip` project installs**:

1. **Installing or downloading third-party skills**: On GitHub repos, URLs, Zip archives, standalone `SKILL.md` files, or `npx skills add`, suggest quarantine scanning first and invoke `safe_fetch_skill`.
2. **Adding unfamiliar MCP servers**: Run read-only `skillguard scan --mcp` before enabling the configuration.
3. **Distilling bloated `caution` skills without installing**: Propose direct rule distillation (including `quarantineId` items) into the managed `AGENTS.md` block instead of mounting the entire bloated package.
4. **Checking suspected model degradation or proxy switching**: Default to the zero-key 8-probe blind session check; run multi-profile API probes only with explicit user approval for quota usage.
5. **Investigating background anomalies or stale missing entries**: Verify the trust baseline and hash-chained ledger; explicitly prune missing entries (`pruneMissing`) after manual skill deletions while logging the audit event.
6. **Portable visual overview**: Call `open_dashboard` to launch an address-bar-free `940×700` desktop app window, or pass `mode: "link"` for inline host preview.

---

## Chat-First Entry Point (13 MCP Tools)

| Tool | Read-Only | Description |
| :--- | :---: | :--- |
| `safe_fetch_skill` | No | Fetch and scan a third-party skill into quarantine (approval remains separate) |
| `audit_local_skills` | Yes | Scan third-party skills locally. Returns up to 5 danger items, 3 caution items, and normal count (`issuesOnly: false` for all, `includeBuiltin: true` for built-ins) |
| `check_quarantine` | Yes | List pending quarantine items or inspect a single item by UUID |
| `approve_quarantine` | No | Approve a safe quarantined item after user confirmation (**never forces `danger`**) |
| `purge_quarantine` | No | Permanently delete a quarantined copy after user confirmation |
| `audit_background_actions` | No | Run `<5ms` incremental trust check and verify the SHA-256 hash-chained ledger; optional `pruneMissing: true` removes missing disk entries |
| `start_session_canary` | No | Track 1: generate a one-time 8-probe blind session challenge (10-minute TTL, answers stay in memory) |
| `submit_session_canary` | No | Track 1: deterministic local grading and anti-cheat ledger verification (no raw TTFT) |
| `run_model_canary` | No | Run 8 reasoning probes and 6 behavior fingerprint prompts using API quota |
| `preview_rule_distill` | Yes | Preview a unified diff for `skillDir`, `skillDirs`, or non-danger `quarantineId` |
| `apply_rule_distill` | No | Rescan and write approved managed rules into `AGENTS.md` in `cwd`; **rejects `danger` / redline quarantine items** |
| `rollback_rule_distill` | No | Restore `AGENTS.md` from `backupPath` if unmodified since apply |
| `open_dashboard` | No | Open `skills`, `quarantine`, `distill`, `canary`, or `audit` in a `940×700` app window (`mode: "link"` returns only the URL) |

> **Prompt-Injection Escalation Guard**: Items rated `danger` or hitting a redline **cannot be force-approved or directly distilled via MCP**. Force approval requires explicit human confirmation in a terminal (`skillguard quarantine approve <id> <target-dir> --force`) or in the local dashboard.

### MCP Apps Inline Cards + Redacted Summary

MCP Apps–capable hosts render interactive cards from `ui://skillguard/panel.html` right inside chat, supporting finding filters, evidence drawers, quarantine review, ledger checks, probe scores, and rule diffs. Other hosts display a compact redacted summary with one navigation line:

```text
Scanned 81 skills (third-party only).
0 danger, 3 caution, 78 normal.
Shortcuts — Scan skills / Quarantine / Audit activity / Distill rules / Test models / Open dashboard
```

---

## One-Command Dual Bundle Setup (`skillguard setup`)

For writable hosts, `setup` configures MCP **and installs the complete companion `skill/` bundle** (`SKILL.md` + `references/playbooks.md`) in the same backup and `--rollback` transaction:

```bash
skillguard setup --target all --print-only
skillguard setup --target codex
skillguard setup --rollback <backup-path>
```

| `--target` | MCP Config Target | Companion Skill Target | Behavior |
| --- | --- | --- | --- |
| `codex` | `~/.codex/config.toml` (tail managed block) | `~/.codex/skills/skillguard` | Dual sync; stops on collisions or unmanaged hand-written skill dirs |
| `claude` | `~/.claude.json` | `~/.claude/skills/skillguard` | Updates plain JSON with backup; prints snippet for JSONC |
| `antigravity` | `~/.gemini/config/mcp_config.json` | `~/.agents/skills/skillguard` | Compatible with existing `~/.gemini/antigravity/mcp_config.json` |
| `orca` | Existing MCP JSON / native registry | `~/.agents/skills/skillguard` | Prints JSON if no supported file is found |
| `dsh` | Prints `cordis.patch.yml` snippet | Zero writes | Discovers `~/.dsh/skills` automatically |
| `t3code` | Prints JSON snippet | Zero writes | Add under Settings → Tools |
| `all` | All detected hosts | Mapped as above | Idempotently returns `unchanged` when both match |

`--print-only`, `dsh`, and `t3code` never write to disk. If an unmanaged or locally edited skill already exists at the target directory, SkillGuard refuses to overwrite it.

---

## Core Design & Default Scope

### Third-Party Skills Only by Default

Using `realpath` resolution, SkillGuard skips official read-only system skill locations from Antigravity, Codex, Claude, and Orca by default, focusing on third-party skills installed from GitHub or manually. Pass `--include-builtin` whenever a global audit is needed.

### Three Engineering Principles

1. **0-Token Deterministic First**: R1–R10 static scanning, industry rules, dual-mode sentinels, tiered runtime hooks, hash-chained audit logs, and watchdog checks execute **100% locally (0 tokens)**.
2. **Simple Outside, Rigorous Inside**: Strictly aligned to OWASP `ASI01–ASI10`, OWASP `AST01–AST10`, and MITRE ATLAS, while presenting **4 rating badges**, **2 progress bars**, and **up to 3 plain-language takeaways**.
3. **Non-Destructive & Reversible**: Every edit to host configs, `hooks.json`, companion skill files, or `AGENTS.md` creates a timestamped backup under `~/.skillguard/backups/`. Rule distillation writes strictly inside `<!-- skillguard:rules:begin/end -->`.

---

## Industry Security Benchmark Matrix

Every scan finding carries `owaspRef` (OWASP ASI), `astRef` (OWASP AST), and `atlasRef` (MITRE ATLAS):

| Rule Group | Threat Scope | OWASP ASI | OWASP AST | MITRE ATLAS |
| --- | --- | --- | --- | --- |
| R1 | Remote pipe-to-shell & stealth execution | `ASI05` | `AST01` | `AML.T0011.002` |
| R2 | Credential theft, exfiltration & Toxic Flow | `ASI03`, `ASI01` | `AST01` | `AML.T0086` |
| R3 | Anti-forensics & stealth | `ASI10` | `AST01` | `AML.T0107` |
| R4 | Steganography, prompt & remote injection | `ASI01` | `AST05` | `AML.T0051`, `AML.T0068` |
| R5 | Persistent poisoning & over-privilege | `ASI06`, `ASI02` | `AST03` | `AML.T0110`, `AML.T0053` |
| R6 | Companion script AST & risky exec | `ASI02`, `ASI05` | `AST06` | `AML.T0053` |
| R7 | Bloat, conflicts & context overhead | `ASI08` | `AST08` | `AML.T0034.002` |
| R8 | Zero-click Markdown image exfiltration | `ASI01`, `ASI09` | `AST01` | `AML.T0077` |
| R9 | Tool shadowing & rug pulls | `ASI02`, `ASI04` | `AST04`, `AST07` | `AML.T0110`, `AML.T0109` |
| R10 | Unpinned deps, install hooks & split payloads | `ASI04`, `ASI05` | `AST02`, `AST01` | `AML.T0010.005`, `AML.T0086` |

| Reference Source | Role in SkillGuard |
| :--- | :--- |
| OWASP ASI01–ASI10 | Agentic risk taxonomy (goal hijack, tool misuse, supply chain). [OWASP Top 10 for Agentic Applications](https://genai.owasp.org/top-10-for-agentic-applications-2026/) |
| OWASP AST01–AST10 | Skill risk taxonomy (remote prompts, privilege drift, updates). [OWASP Agentic Skills Top 10](https://owasp.github.io/www-project-agentic-skills-top-10/top10) |
| MITRE ATLAS | Technique identifiers for tool abuse, tampering, exfiltration, and supply chain. [MITRE ATLAS](https://atlas.mitre.org/) |
| NIST AI RMF | Govern/Map/Measure/Manage alignment for audit trails and baseline reviews. [NIST AI 100-1](https://doi.org/10.6028/NIST.AI.100-1) |
| NVIDIA SkillSpector | Behavior vs. declared-privilege checks for read-only skills with scripts. [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) |
| Snyk Agent Scan | MCP config discovery and Toxic Flow triangle heuristics. [Snyk Agent Scan](https://github.com/snyk/agent-scan) |
| Cisco AI Defense | Static AST evidence and CI scan reporting patterns. [Cisco Skill Scanner](https://cisco-ai-defense.github.io/docs/skill-scanner) |
| OASIS SARIF 2.1.0 | Standardized export with rule IDs, redacted messages, locations, and reference tags. [OASIS SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html) |

### 20-Fixture Red-Team & Efficiency Suite

`test/fixtures/skills/` includes **20 harmless static fixtures** (`example.invalid` URLs only): 3 benign baselines (0 false positives), 10 red-team fixtures, 4 industry-aligned rule fixtures (`SG-TXF-01`, `SG-AST-05`, `SG-SPC-01`, `SG-SPC-02`), and 3 efficiency/anti-degradation fixtures.

---

## Dual-Mode Sentinel & Missing-Baseline Pruning

- **Mode A | Watch Daemon**: `skillguard watch --notify` monitors third-party skill folders and alerts on unregistered skills, symlinks, or tampered files.
- **Mode B | Daemonless `<5ms` Fallback**: Hooks and `audit_background_actions` run a lock-free `mtime / ctime / size / nlink` check, escalating to full SHA-256 verification and `SG-SHD-02` on drift.
- **Explicit Pruning**: After manually deleting an approved skill, run `skillguard audit --prune-missing` or `audit_background_actions({ pruneMissing: true })`. Only entries confirmed missing on disk (`ENOENT`) are removed, and a `prune_trust` entry is appended to the ledger.

---

## Unified Model Canary Probe

1. **Track 1 | Zero-API-Key Blind Session**: `start_session_canary` generates 8 randomized in-memory probes (10-minute TTL); `submit_session_canary` grades locally and checks the ledger for tool assistance (does not measure raw TTFT).
2. **Track 2 | Multi-Profile API Benchmark**: Configure `canaryProfiles` in `~/.skillguard/config.json` (environment variable names `apiKeyEnv` only, never plaintext keys) and run `skillguard canary --profile gpt --profile gemini`. Measures cold TTFT, throughput, 8 reasoning scores, and 6 behavior fingerprint prompts (`behaviorHash`, `driftRate`, `responseModel`, `systemFingerprint`).

---

## Quick Start

Requirement: **Node.js `>= 22.13`**.

```bash
npm ci
npm run build
npm test

# Build local web dashboard
npm --prefix web ci
npm --prefix web run build
```

| Command | Example | Description |
| :--- | :--- | :--- |
| `scan` | `skillguard scan --all --pretty` / `--mcp --format sarif` | Local skill scan or read-only MCP config audit (`SARIF 2.1.0`) |
| `watch` | `skillguard watch [--notify] [--include-builtin]` | Daemon monitoring third-party skill directories |
| `fetch` | `skillguard fetch <source>` | Safely fetch a skill into quarantine and scan it |
| `quarantine` | `skillguard quarantine list\|approve <id> <target-dir> [--force]\|purge <id>` | Manage quarantined items |
| `audit` | `skillguard audit [--prune-missing]` | Verify hash-chained ledger; optionally prune missing baselines |
| `canary` | `skillguard canary --profile gpt --profile gemini` / `--history` | Run 8 reasoning + 6 fingerprint probes |
| `distill` | `skillguard distill analyze\|preview\|apply\|rollback ...` | Multi-skill or `--quarantine-id <id>` distillation (blocks `danger`) |
| `hook` | `skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | Tiered runtime hook inspection and management |
| `mcp` | `skillguard mcp` | Start stdio MCP server (13 tools + MCP Apps resource) |
| `setup` | `skillguard setup --target all [--print-only]` / `--rollback <path>` | Dual bundle setup (MCP + companion `skill/`) and rollback |
| `ui` | `skillguard ui --open --idle-timeout 1800000` | Launch the address-bar-free `940×700` desktop window |

### Portable `940×700` Desktop Window

`skillguard ui --open` and `open_dashboard` launch a dedicated, address-bar-free `940×700` Chromium app window (Edge / Chrome / Chromium) bound strictly to `127.0.0.1` (`4319–4339`). Background-started instances exit automatically after 30 minutes of inactivity. Use `open_dashboard({ mode: "link" })` for inline host preview.

---

## Transparent Security Boundaries

1. **Localhost Only**: The REST API binds strictly to `127.0.0.1`.
2. **No Plaintext Keys on Disk**: `canaryProfiles` allows only environment variable names (`apiKeyEnv`).
3. **Automatic Backups & Non-Destructive Writes**: `setup`, `distill apply`, and `hook install/uninstall` back up originals under `~/.skillguard/backups/`.
4. **Local Hash-Chain Ledger Limits**: `ledger.jsonl` detects tampering via SHA-256 chaining and a tail checkpoint, within the limits of same-user filesystem access.
5. **Deterministic Scope**: Static rules cover known high-risk patterns, steganography, AST checks, and split payloads, without replacing human review of novel business logic.

---

## License

Released under the [MIT License](LICENSE).
