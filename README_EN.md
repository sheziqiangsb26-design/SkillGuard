<div align="center">

# SkillGuard

**A local supply-chain firewall and compounding lesson engine for AI coding agent skills**

*100% Local-First · 0-Token Static Audits · No Cloud Server · Zero Telemetry*

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-1.0.0-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![MITRE ATLAS](https://img.shields.io/badge/MITRE-ATLAS-1d4ed8?style=flat-square)
![SARIF](https://img.shields.io/badge/SARIF-2.1.0-0369a1?style=flat-square)
![Local Scan](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

---

## Why SkillGuard?

Installing third-party `SKILL.md` bundles and MCP servers across **Codex, Antigravity, Claude Code, Orca, Cursor, Windsurf, DeepSeek Harness, and WorkBuddy** introduces four recurring engineering failures:

1. **Blind installation of untrusted skills**: Third-party bundles can embed companion scripts, hidden Unicode steganography, prompt injections, privilege-escalation instructions, or silent post-install tampering (rug pulls).
2. **Context bloat that silently degrades agent quality**: Multi-thousand-token instructions and conflicting rules crowd out working context.
3. **Hard-won adjustments vanish on the next session**: Custom preferences refined over a live task rarely make it cleanly, safely, and reversibly into `AGENTS.md`.
4. **Hard-to-spot session drift and proxy model downgrades**: When output quality drops, it is difficult to separate rule conflicts and context rot from silent API model substitution.

**SkillGuard v1.0 (`1.0.0`)** runs **100% locally on your own machine**—no backend service to host, no account required, and zero uploads of source code, prompts, or credentials. Every scan, quarantine vault, audit ledger, and optional desktop panel stays inside `~/.skillguard/` and `127.0.0.1`.

```mermaid
flowchart LR
  Gate["Step 1: Quarantine Gate<br/>Single · Bundles · Large Asset Packs<br/>Multi-Host Approval"] --> Guard["Step 2: Silent Sentinel<br/>Dual-Mode Watch · Tiered Hook<br/>SHA-256 Hash-Chained Ledger"]
  Guard --> Evolve["Step 3: Lesson Distillation<br/>In-Chat Markdown & .md Preview<br/>Reversible AGENTS.md"]
  Evolve -.->|"On-demand diagnostics"| Canary["Step 4: Model Identity & Drift<br/>Keyless L1-L3 Battery<br/>API 20-Sample JS Divergence"]
```

---

## Four Plain-Language Workflows (Chat-First, Zero Popup Noise)

Once connected, most daily actions finish directly inside chat without interrupting your flow:

| What you ask your agent | What SkillGuard does |
| :--- | :--- |
| **"Audit my local skills"** | Skips official read-only built-ins by default and audits third-party skills only. Returns concise `host/skill \| verdict \| 1-line reason` entries and saves full evidence under `~/.skillguard/reports/` |
| **"Inspect this GitHub skill repo or ZIP"** | Supports single skills, multi-skill repositories (`plugin.json` or nested `**/SKILL.md`), and large asset packs (up to 32,768 entries with streaming `.svg` checks). Stages into quarantine first and locks dangerous bundle members individually |
| **"Distill these preferences or skills into AGENTS.md"** | Outputs readable Markdown and a clickable local `.md` preview link right in chat (supporting balanced multi-skill 600-token budgets and **Chinese review -> concise English write** workflows), then applies with backup, rollback, and lesson archival |
| **"Check current model identity and drift"** | Runs a keyless four-part engineering battery (`Tier-A / Tier-B / Tier-C` + behavior drift) or an authorized API purity audit with 20 short single-token samples (`D_JS` divergence) plus cache and reasoning-signature checks |

> **Dashboard stays out of your way**: Regular MCP tools never force popups or web previews. Only explicit requests to **"open the dashboard"** launch the address-bar-free `940×700` local window for high-bandwidth tasks: **multi-skill bundle matrices & multi-host checkbox approval**, **readable rule & live Markdown editing**, and **human-in-the-loop redline inspection**.

---

## Security Methodology & Authoritative Sources

SkillGuard's rules, quarantine boundaries, distillation guards, and model probes were designed by synthesizing **5 international security standards** and **9 open-source / academic benchmarks**:

### 1. International Security Standards (Triple-Tagged Findings + `SARIF 2.1.0`)

Every static rule group (R1–R10) and industry extension attaches `owaspRef` (OWASP ASI), `astRef` (OWASP AST), and `atlasRef` (MITRE ATLAS), and exports standard **`OASIS SARIF 2.1.0`** for CI pipelines:

| Group | Threat Coverage | OWASP ASI | OWASP AST | MITRE ATLAS |
| :---: | :--- | :---: | :---: | :---: |
| **R1** | Pipe-to-shell, stealth `iex` / subshell remote execution | `ASI05` | `AST01` | `AML.T0011.002` |
| **R2** | Credential theft, env exfiltration & **Toxic Flow** triangle | `ASI03`, `ASI01` | `AST01` | `AML.T0086` |
| **R3** | Anti-forensics, log wiping & stealth suppression | `ASI10` | `AST01` | `AML.T0107` |
| **R4** | Unicode steganography, prompt & remote-instruction injection | `ASI01` | `AST05` | `AML.T0051`, `AML.T0068` |
| **R5** | Persistent rule/config tampering & over-privileged scripts | `ASI06`, `ASI02` | `AST03` | `AML.T0110`, `AML.T0053` |
| **R6** | Companion script AST inspection & bounded Base64/Hex decoding | `ASI02`, `ASI05` | `AST06` | `AML.T0053` |
| **R7** | Instruction bloat, cross-skill conflicts & context overhead | `ASI08` | `AST08` | `AML.T0034.002` |
| **R8** | Zero-click Markdown remote image exfiltration | `ASI01`, `ASI09` | `AST01` | `AML.T0077` |
| **R9** | Tool shadowing & post-install rug pulls | `ASI02`, `ASI04` | `AST04`, `AST07` | `AML.T0110`, `AML.T0109` |
| **R10** | Unpinned packages, install hooks & split-payload exfiltration | `ASI04`, `ASI05` | `AST02`, `AST01` | `AML.T0010.005`, `AML.T0086` |

### 2. Industry Open-Source & Research Foundations

| Domain | Reference / Open-Source Benchmark | How SkillGuard Adopts It |
| :--- | :--- | :--- |
| **Agent & Skill Taxonomies** | [OWASP Top 10 for Agentic Applications (ASI01–10)](https://genai.owasp.org/top-10-for-agentic-applications-2026/) · [OWASP Agentic Skills Top 10 (AST01–10)](https://owasp.github.io/www-project-agentic-skills-top-10/top10) · [MITRE ATLAS](https://atlas.mitre.org/) · [NIST AI RMF (AI 100-1)](https://doi.org/10.6028/NIST.AI.100-1) | Shapes redline classification, physical quarantine staging, SHA-256 trust baselines, append-only hash-chained audit logs, and human sign-off |
| **Behavior vs. Privilege Auditing** | [**NVIDIA SkillSpector**](https://github.com/NVIDIA/SkillSpector) | Inspires cross-checking declared read-only claims against companion scripts (`SG-SPC-01`) and reducing false positives for legitimate named-key public API usage |
| **MCP & Toxic Flow Detection** | [**Snyk Agent Scan (formerly Invariant `mcp-scan`)**](https://github.com/snyk/agent-scan) | Inspires read-only local MCP config auditing (`skillguard scan --mcp`), tool-shadowing checks, and **Toxic Flow** (private data source + untrusted input + outbound sink, `SG-TXF-01`) |
| **Lightweight AST & CI Reporting** | [**Cisco AI Defense Skill Scanner**](https://cisco-ai-defense.github.io/docs/skill-scanner) · [OASIS SARIF 2.1.0](https://docs.oasis-open.org/sarif/) | Uses lazy-loaded `@babel/parser` for static JS/TS AST inspection (zero 22 MB+ `typescript` runtime dependency) and standardized `SARIF 2.1.0` output |
| **Model Identity & Anti-Downgrade** | [**HoneyMeta/ccfingerprint**](https://github.com/HoneyMeta/ccfingerprint) · [**claude-skill-model-fingerprint**](https://github.com/rt22766/claude-skill-model-fingerprint) · [***One Token Is Enough* (arXiv:2607.10252)**](https://arxiv.org/abs/2607.10252) · [**ToseaAI/llm-fingerprint-detector**](https://github.com/ToseaAI/llm-fingerprint-detector) · [**yiios/llm-api-purity-check**](https://github.com/yiios/llm-api-purity-check) | Replaces vanity 100-point scores with keyless L1–L3 engineering tiers (including in-memory Unified Diff grading), knowledge-window anchors, style signatures, and API 20-sample Jensen–Shannon divergence (`D_JS`) + cold/warm cache & reasoning-signature purity checks |
| **Compounding Practice Lessons** | **Self-Improving Agent / Everything Claude Code / Compound Engineering** | Combines live conversation corrections (`draftRules`), cross-file `references/` parameter extraction, and balanced multi-skill distillation directly into reversible `AGENTS.md` managed blocks |

### 3. Practical Noise Reduction Without Weakening Redlines

- **Official public API clarity**: Skills that read named business keys (e.g., `OPENAI_API_KEY`, `DASHSCOPE_API_KEY`, `PEXELS_API_KEY`) to call recognized official public APIs can be rated **`good`** with transparent outbound-domain disclosure, while reads of `~/.ssh`/`~/.aws`/browser credentials, full-environment dumps, webhooks, bare IPs, or tunnels remain **`danger`** redlines.
- **Large asset bundles & streaming `.svg` checks**: Quarantine allows up to **32,768 total entries** (4,096 non-static code/doc files, 64 MiB expanded cap, Zip Bomb ratio checks). Binary media are header-verified and hashed; `.svg` files are streamed for `<!ENTITY`, `<script`, `on*=`, `javascript:`, `<foreignObject`, and external links.
- **Cross-platform junction safety**: Resolves legitimate parent-chain directory junctions (such as symlinked `.codex` roots on Windows) while still strictly blocking symlinks and hard links inside skill packages via `lstatSync`.
- **20 Harmless Red-Team & Efficiency Fixtures (130 automated tests)**: `test/fixtures/skills/` contains 3 benign baselines (0 false positives), 10 red-team fixtures, 4 industry-rule fixtures, and 3 efficiency fixtures using `example.invalid` only.

---

## Quick Start (Node.js `>= 22.13`)

### Install from npm

```bash
npm install --global @szq20000510/skillguard
skillguard setup --target all --print-only
skillguard setup --target codex        # or antigravity / claude / orca / all
```

### Install from source

```bash
# 1. Clone and build locally (zero cloud backend needed)
git clone https://github.com/sheziqiangsb26-design/SkillGuard.git
cd SkillGuard
npm ci && npm run build
npm --prefix web ci && npm --prefix web run build

# 2. Run the full test suite (130 tests + 20 red-team fixtures)
npm test

# 3. Preview or install MCP + companion skill/ bundle with automatic backup
node dist/cli.js setup --target all --print-only
node dist/cli.js setup --target codex        # or antigravity / claude / orca / all
```

> **Reload reminder**: After rebuilding or running `setup`, reload the host MCP connection or open a new chat window so updated tools take effect.

### 9 Auto-Detected Hosts + Persistent Custom Targets

- **Multi-host checkbox approval**: Automatically detects installed skill roots across **Antigravity, Codex, Claude, Orca, Cursor, Windsurf, DeepSeek Harness, WorkBuddy, and OpenClaw**, supporting atomic multi-host installs with full rollback on error;
- **Persistent custom harnesses**: Save any additional local harness skill directory under `~/.skillguard/config.json` (protected by file locks) via the UI or `POST /api/targets` for one-click reuse.

---

## MCP Tools & CLI Reference

<details>
<summary><b>15 MCP Tools</b></summary>

| Tool | Read-Only | Description |
| :--- | :---: | :--- |
| `safe_fetch_skill` | No | Fetch single skills, multi-skill repos, or local ZIPs into quarantine and scan them |
| `audit_local_skills` | No | Audit third-party skills by default and save full evidence (`includeBuiltin`, `issuesOnly`, `reportId`) |
| `check_quarantine` | Yes | List pending quarantine items or inspect an item and its bundle members by UUID |
| `approve_quarantine` | No | Install approved items using `host` / `hosts`, `targetDir`, and optional `subSkills` (MCP physically forbids `force`) |
| `purge_quarantine` | No | Permanently delete a quarantined copy after user confirmation |
| `audit_background_actions` | No | `<5ms` incremental trust check + SHA-256 hash-chained ledger verification; optional `pruneMissing` |
| `start_session_canary` | No | Issue a one-use keyless L1–L3 challenge as lossless JSON in `content[0].text` (10-minute TTL) |
| `submit_session_canary` | No | Grade engineering tiers, capture knowledge/style signals, check ledger for assistance, output `Tier-A / B / C` |
| `run_model_canary` | No | On-demand API purity audit: 20 short samples (`D_JS`) + 4 engineering probes + cold/warm cache pair |
| `preview_rule_distill` | Yes | Supports `draftRules + skillName`, multiple skills, or quarantine items; returns Markdown, diff, `.md` preview link, and `previewHash` |
| `apply_rule_distill` | No | Verifies `previewHash`, rescans, backs up, updates valid workspace `AGENTS.md` managed blocks, and archives lessons |
| `rollback_rule_distill` | No | Restores rules from `backupPath` if untouched since apply |
| `record_skill_lesson` | No | Saves a confirmed correction scoped to the current project by default (or explicit `global`) |
| `list_skill_lessons` | Yes | Lists project and global lessons with hit counts and promotion status |
| `open_dashboard` | No | Opens the address-bar-free `940×700` local window on explicit request (`mode: "link"` returns the URL only) |

</details>

<details>
<summary><b>CLI Subcommands & Local Storage Layout</b></summary>

```bash
skillguard scan --all --pretty
skillguard scan --mcp --format sarif
skillguard fetch <https-git-or-zip-or-dir>
skillguard quarantine approve <id> <target-dir> [--sub-skill ...]
skillguard watch --notify
skillguard audit [--prune-missing]
skillguard distill analyze|preview|apply|rollback ...
skillguard canary --profile gpt gemini
skillguard hook check [command] / install|rollback
skillguard mcp
skillguard ui --open
```

All local state lives in `~/.skillguard/` (override via `SKILLGUARD_HOME`):

```text
~/.skillguard/
  config.json              # Whitelist, customTargets, extraDirs, canaryProfiles (env var names only)
  trust-registry.json      # SHA-256 hashes & timestamps of approved skills
  quarantine/<id>/         # Physical quarantine staging
  reports/<reportId>.json  # Full scan evidence (latest 50 retained)
  previews/distill-*.md    # Clickable local Markdown distill previews (latest 50 retained)
  lessons.jsonl            # Project-scoped & global confirmed lessons
  audit/ledger.jsonl       # Append-only SHA-256 hash-chained audit ledger
  audit/hook-window.json   # Sliding command window for split-payload detection
  canary/history.jsonl     # Session & API canary baseline history
  backups/                 # Automatic timestamped backups before any write
```

</details>

---

## Transparent Security Boundaries

1. **Localhost Only**: The local API and portable dashboard bind strictly to `127.0.0.1` (`4319–4339`) and exit after 30 minutes of inactivity.
2. **No Plaintext Keys on Disk**: `canaryProfiles` stores environment variable names (`apiKeyEnv`) only and rejects common secret prefixes.
3. **Non-Destructive & Reversible**: Every edit to host configs, `hooks.json`, companion skills, or `AGENTS.md` creates a timestamped backup under `~/.skillguard/backups/`.
4. **Honest Detection Limits**: Static checks do not replace human review of novel business logic; keyless session probes cannot lock down an exact model minor revision under host prompt wrappers; local hash-chain logs operate within same-user filesystem threat boundaries.

---

## License

Released under the [MIT License](LICENSE).
