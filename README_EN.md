<div align="center">

# SkillGuard v1.0

**A supply-chain firewall for agent skills and a local library for lessons learned in practice**

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-1.0.0-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard provides deterministic local protection before installing and while running third-party agent skills. Its two-layer `skill/` bundle and **15 MCP tools** let you scan a repository, install its skills selectively, and turn user-approved corrections into project rules with backups. Static scanning, MCP config audits, and `SARIF 2.1.0` exports use **0 model tokens**.

---

## When to use SkillGuard

The companion skill uses a main file under 350 estimated tokens and loads its playbook as needed. [Main skill](skill/SKILL.md) · [Playbook](skill/references/playbooks.md)

1. **Installing third-party skills.** Use `safe_fetch_skill` for HTTPS Git repositories, local ZIP archives, and skill directories. Confirm which skills to install after scanning.
2. **Adding unfamiliar MCP servers**: Run read-only `skillguard scan --mcp` before enabling the configuration.
3. **Distilling bloated `caution` skills without installing**: Propose direct rule distillation (including `quarantineId` items) into the managed `AGENTS.md` block instead of mounting the entire bloated package.
4. **Checking session stability.** Start with the keyless capability and behavior probes. API comparisons use model quota and run on request.
5. **Investigating background anomalies or stale missing entries**: Verify the trust baseline and hash-chained ledger; explicitly prune missing entries (`pruneMissing`) after manual skill deletions while logging the audit event.
6. **Opening the dashboard.** Call `open_dashboard` when the user explicitly requests it. Use `mode: "link"` to return the local link.
7. **Making a conversation correction a project rule.** On explicit request, propose the rule and review the Markdown diff in chat. Apply and archive it after confirmation.

---

## 15 MCP tools

| Tool | Read-Only | Description |
| :--- | :---: | :--- |
| `safe_fetch_skill` | No | Fetch and scan a third-party skill into quarantine (approval remains separate) |
| `audit_local_skills` | No | Scan third-party skills and save a local report. `includeBuiltin: true` includes built-ins, `issuesOnly: false` shows more safe results, and `reportId` reads a saved report |
| `check_quarantine` | Yes | List pending quarantine items or inspect a single item by UUID |
| `approve_quarantine` | No | Install a single skill or the safe bundle members named in `subSkills` after confirmation |
| `purge_quarantine` | No | Permanently delete a quarantined copy after user confirmation |
| `audit_background_actions` | No | Run `<5ms` incremental trust check and verify the SHA-256 hash-chained ledger; optional `pruneMissing: true` removes missing disk entries |
| `start_session_canary` | No | Generate a one-use keyless challenge with complete JSON in `content[0].text` and a 10-minute time limit |
| `submit_session_canary` | No | Grade capability, capture knowledge and formatting signals, and check the ledger for observed assistance |
| `run_model_canary` | No | Send 20 short samples by default, four engineering questions and a cold/warm cache pair |
| `preview_rule_distill` | Yes | Accept `draftRules` plus `skillName` on their own. Return Markdown, a concise diff, and `previewHash` |
| `apply_rule_distill` | No | Verify `previewHash`, rescan, back up and update the managed block of `AGENTS.md`, then archive confirmed draft rules |
| `rollback_rule_distill` | No | Restore `AGENTS.md` from `backupPath` if unmodified since apply |
| `open_dashboard` | No | Open `skills`, `quarantine`, `distill`, `canary`, or `audit` in a `940×700` app window (`mode: "link"` returns only the URL) |
| `record_skill_lesson` | No | Save an explicitly approved correction in the current project by default |
| `list_skill_lessons` | Yes | List visible lesson IDs, counts, and promotion status |

Dangerous bundle members stay locked individually. A human can confirm a force install of a dangerous single skill in the local dashboard or pass `--force` in a terminal. Direct distillation rejects dangerous quarantine content.

### One-line scan results and local reports

Ordinary tools return text directly. Scan lines show a readable host and directory, the verdict and a short reason with any recognized official outbound hosts. Duplicate display names get `#2` and `#3` suffixes. Quarantine uses UUIDs. Full evidence goes to `~/.skillguard/reports/<reportId>.json`, with the latest 50 retained. Query a report through `audit_local_skills` with `reportId` and optionally `skillName`. Only `open_dashboard` attaches the MCP Apps interface.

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

> **Reminder**: After rebuilding or running `setup`, reload the host MCP connection or open a new chat window so the updated tools take effect.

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
| OASIS SARIF 2.1.0 | Standardized export with rule IDs, redacted messages, locations, and reference tags. [OASIS SARIF](https://docs.oasis-open.org/sarif/) |

### 20-Fixture Red-Team & Efficiency Suite

`test/fixtures/skills/` includes **20 harmless static fixtures** (`example.invalid` URLs only): 3 benign baselines (0 false positives), 10 red-team fixtures, 4 industry-aligned rule fixtures (`SG-TXF-01`, `SG-AST-05`, `SG-SPC-01`, `SG-SPC-02`), and 3 efficiency/anti-degradation fixtures.

---

## Dual-Mode Sentinel & Missing-Baseline Pruning

- **Mode A | Watch Daemon**: `skillguard watch --notify` monitors third-party skill folders and alerts on unregistered skills, symlinks, or tampered files.
- **Mode B | Daemonless `<5ms` Fallback**: Hooks and `audit_background_actions` run a lock-free `mtime / ctime / size / nlink` check, escalating to full SHA-256 verification and `SG-SHD-02` on drift.
- **Explicit Pruning**: After manually deleting an approved skill, run `skillguard audit --prune-missing` or `audit_background_actions({ pruneMissing: true })`. Only entries confirmed missing on disk (`ENOENT`) are removed, and a `prune_trust` entry is appended to the ledger.

---

## Keyless session and API endpoint canaries

The seeded L1–L3 battery tests state tracing, nested tool arguments, interleaved writes and a scoped Unified Diff. The grader applies the patch in memory and compares the final file byte for byte.

1. **Blind session.** Submit `answers`, `knowledgeAnswers` and `formatSample` within ten minutes. The result reports Tier-A (stable), Tier-B (mild degradation) or Tier-C (significant degradation). Knowledge anchors describe date-window recall without affecting the tier. Style drift uses history for the same model label, host and reasoning effort. The ledger flags assistance it observes. Host prompts can shift these signals, so the session cannot identify an exact model revision.
2. **API comparison.** Set `apiKeyEnv` in each profile and run `skillguard canary --profile gpt gemini`. Each profile sends 26 requests by default, including 20 independent short samples, four engineering questions and a sequential cold/warm pair. The short sampling targets under 1,000 tokens. Engineering and the long cache prompt cost extra. Compare same-endpoint, same-profile and same-model history with per-language Jensen–Shannon divergence (0–1), a bootstrap 95% interval and a permutation test. Protocol evidence includes reasoning usage and signature structure, cache accounting, model and system metadata, cold time to first token and output throughput.
3. **Verdicts.** The first usable, protocol-consistent run yields `baseline_created`. `verified` indicates consistency with that local baseline. `drift` indicates a fluctuation or insufficient evidence. `suspected_downgrade` requires significant distribution divergence plus a capability or protocol anomaly. Results depend on reference provenance and sample quality. A warm-request cache miss is a valid observation.

The diagnostic methods draw on deterministic ability probes, knowledge anchors, single-character distributions and cache controls. [CCFingerprint](https://github.com/HoneyMeta/ccfingerprint) · [Claude Model Fingerprint](https://github.com/rt22766/claude-skill-model-fingerprint) · [One Token Is Enough](https://arxiv.org/abs/2607.10252) · [LLM Fingerprint Detector](https://github.com/ToseaAI/llm-fingerprint-detector) · [API Purity Check](https://github.com/yiios/llm-api-purity-check)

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
| `quarantine` | `skillguard quarantine approve <id> <target-dir> --sub-skill <selector...>` | Select bundle members by ID or name, with `list` and `purge` for managing entries |
| `audit` | `skillguard audit [--prune-missing]` | Verify hash-chained ledger; optionally prune missing baselines |
| `canary` | `skillguard canary --profile gpt gemini` / `--history` | Probe capability, short-sample distributions and caching, or read history |
| `distill` | `skillguard distill analyze\|preview\|apply\|rollback ...` | Use multiple skill directories or `--quarantine-id <id> --sub-skill <selector>` |
| `hook` | `skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | Tiered runtime hook inspection and management |
| `mcp` | `skillguard mcp` | Start stdio MCP server (15 tools and MCP Apps resource) |
| `setup` | `skillguard setup --target all [--print-only]` / `--rollback <path>` | Dual bundle setup (MCP + companion `skill/`) and rollback |
| `ui` | `skillguard ui --open --idle-timeout 1800000` | Launch the address-bar-free `940×700` desktop window |

### Bundles, distillation, and practical lessons

SkillGuard detects a root `SKILL.md` first, checks plugin manifests next, and then searches for nested skills. Imports allow up to 32,768 entries, 4,096 non-static files, 16 MiB per file, 64 MiB expanded content, and 128 member skills. ZIP imports check compression ratios and imports reserve twice the maximum expanded size. Binary media are header-checked and hashed. SVGs are streamed for active-content checks. Approval rescans each selected subtree and verifies the installed copy against its scanned hash.

A named business environment variable used with its matched official API can receive a `good` rating and outbound-host disclosure. Credential store reads, full environment exfiltration, webhooks, bare IPs and private tunnels still trigger redlines. Loopback addresses support local service diagnostics.

```sh
skillguard distill preview --quarantine-id <id> --sub-skill <selector> --json
skillguard distill apply --quarantine-id <id> --sub-skill <selector> --preview-hash <previewHash>
```

Distillation follows references under the skill's `references/` and `static/` directories up to two levels, within a 256 KiB budget. User-approved corrections take priority, followed by literal engineering settings and general rules. The 600-token limit includes the managed-block markers.

Local lessons live in `~/.skillguard/lessons.jsonl` and default to the current project. On explicit request, the agent proposes conversation-derived `draftRules` and a `skillName`. The preview merges related project lessons and existing managed rules, flags conflicting values and gives the new correction priority. Rules can include inline code and short sentences up to 320 characters. A single confirmation applies the preview and archives the rules as `promoted`. Similar repeated corrections increment `hitCount`. The returned `backupPath` alias can restore the rule document. [REST contract](docs/SPEC.md#5-本机-rest-api-契约)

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
