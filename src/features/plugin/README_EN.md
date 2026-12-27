<div align="center">
  <!-- plugin-badges:start -->
  <!-- plugin-badges:end -->
  <p><strong>English</strong> | <a href="#ภาษาไทย">ไทย</a> | <a href="#quick-start">Quick Start</a> | <a href="#cli-reference">CLI</a> | <a href="#paths">Paths</a></p>
</div>

---

All-in-one Antigravity toolkit (plugin id `agy-kit`) unifying the native plugin UI, sidecar services, patcher, local proxy, and optional model gateway under one CLI. Version 2 consolidates the toolkit into one package (`src/` + `native/`) and migrates legacy plugin and model-addon installs non-destructively.

## Features

| Area | Highlights |
| :--- | :--- |
| **Native Plugin UI** | Sidebar control center, context and speed telemetry, dual-ring quota gauges, compact layout, stage updates, and task-progress overview panels. |
| **Usage Dashboard** | Desktop and `agy` CLI usage combined with a 53-week heatmap, request and cache-anomaly views, quota samples, pricing, currency conversion, and optional shared-folder or SSH sync (no chat bodies synced). |
| **Session Tools** | Full-history session branching, inline message editing, full-text message and code search, long-paste `.txt` attachments, file mentions for large drops, and folder-to-project creation. |
| **Languages** | Multi-language UI including English and Thai, plus hot-reloadable `custom-i18n.json` overrides. See [docs](https://github.com/EEMEEMMEEx/agy-kit/tree/main/src/features/plugin/docs) for agent guides and optional packs. |
| **Accounts and Network** | Optional multi-account switching via OS credential vaults, no-TUN HTTP/SOCKS5 proxy with auto-detection, SSH remote and WSL2 support, and cross-platform launchers. |
| **Patcher, Gateway, Rust** | Anchored AST `app.asar` patcher with verified backup, drift refusal, and automatic rollback; loopback-only proxy (`:50999`) and model gateway (`:51000`, dashboard `:51001`); state-schema-3 patch engine; 10 `napi` Rust crates with JS fallbacks. |

> **AI assistants (off by default):** thinking and title translation, composer Tab intent prediction, local Codex or custom-provider MCP subagents, and OpenAI, OpenAI Responses, Anthropic, and Gemini providers.

## Requirements

- Node.js `>= 22.13.0` (or Antigravity's bundled `agy-node` runtime)
- Antigravity `2.33+` (verified through `2.43.1` on Windows)
- Windows, macOS, Linux, or WSL2

## Quick Start

One-line installer:

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
```

```sh
# macOS / Linux / WSL2
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh
```

Or from a local clone:

```powershell
# Windows (PowerShell)
.\install.ps1 --all
```

```sh
# macOS / Linux / WSL2
./install.sh --all
```

Verify or configure, then reopen Antigravity to load updated files and this overview:

```bash
agy-kit doctor
agy-kit init
```

Reinstalling keeps saved settings and never closes Antigravity.

## CLI Reference

| Command | Purpose |
| :--- | :--- |
| `agy-kit init` | First-time setup wizard |
| `agy-kit install` / `uninstall` | Install or remove components (`--all`, `--plugin`, `--patch`, `--gateway`, `--proxy`, `--ide`, `--autostart`, `--dry-run`) |
| `agy-kit plugin` | Manage the plugin and sidecar (`install`, `uninstall`, `status`, `sync`, `preview`, `fork-session`) |
| `agy-kit patch` | Patch, verify, or restore `app.asar` (`apply`, `check`, `restore`, `reapply`, `self-test`, `compat`) |
| `agy-kit gateway` | Manage the optional model routing gateway (`setup`, `start`, `stop`, `status`) |
| `agy-kit proxy` | Manage the local desktop proxy (`start`, `stop`, `status`) |
| `agy-kit ide` | Configure IDE integration (`check`, `apply`, `restore`, `status`, `launch`, `mcp`) |
| `agy-kit mcp` | Launch built-in MCP servers (`model-delegation`, `external-agent`) |
| `agy-kit doctor` | Run unified diagnostics and safe repair (`--repair`) |
| `agy-kit config` | Inspect or atomically sync providers and pricing (`providers`, `pricing`, `sync`) |
| `agy-kit backup` | Export or import configs (`export`, `import`; `--redact`, `--encrypt --passphrase <pw>`) |
| `agy-kit update` | Preflight or apply an upgrade (`check`, `prepare`, `apply`) |
| `agy-kit migrate` | Journaled migration for legacy plugin and model-addon installs (`--dry-run`, `--resume`, `--rollback-v1`, `--finalize`) |

## Paths

| Path | Purpose |
| :--- | :--- |
| `~/.gemini/config/plugins/agy-kit/` | Installed plugin files, including this overview |
| `~/.gemini/antigravity/plugin_data/agy-kit/` | Saved settings (`kit-config.json`, `settings.json`, `custom-i18n.json`), account metadata, quota samples, and caches |
| `~/.gemini/antigravity/sidecar_data/agy-kit/` | Sidecar runtime data |
| `%LOCALAPPDATA%\agy-kit` / `~/Library/Application Support/agy-kit` / `~/.local/state/agy-kit` (`AGY_KIT_STATE_DIR`) | Core state root: schema-v2 `config.json`, `state/`, `backups/`, `logs/`, `run/` |
| `~/.gemini/antigravity/agy-kit-patch.lock` | Shared patch lock preventing Antigravity relaunch while patching |

---

## ภาษาไทย

ชุดเครื่องมือรวมสำหรับ Antigravity (plugin id `agy-kit`) รวม UI ปลั๊กอิน, sidecar ศูนย์ควบคุม, ตัวแพตช์ `app.asar`, พร็อกซีในเครื่อง และโมเดลเกตเวย์แบบเลือกเปิดใช้ไว้ใน CLI เดียว เวอร์ชัน 2 รวมโค้ดเป็นแพ็กเกจเดียว (`src/` + `native/`) พร้อมย้ายข้อมูลจากปลั๊กอินและส่วนเสริมโมเดลรุ่นก่อนแบบไม่ทำลายข้อมูลเดิม

| หมวด | ความสามารถหลัก |
| :--- | :--- |
| **UI ปลั๊กอิน** | แผงควบคุมด้านข้าง, สถิติบริบทและความเร็ว, โควตาแบบวงแหวนคู่, เลย์เอาต์กระชับ, การอัปเดตเป็นช่วง และแผงความคืบหน้าของงาน |
| **แดชบอร์ดการใช้งาน** | รวมข้อมูล Desktop และ `agy` CLI พร้อมฮีตแมป 53 สัปดาห์, ตรวจคำขอและแคชผิดปกติ, ตัวอย่างโควตา, ราคาและแปลงสกุลเงิน และซิงก์ผ่านโฟลเดอร์หรือ SSH (ไม่ซิงก์เนื้อหาแชต) |
| **เซสชันและอินพุต** | แตกบทสนทนาทั้งประวัติ, แก้ไขข้อความในแชต, ค้นหาเต็มข้อความและโค้ด, แนบข้อความยาวเป็น `.txt`, อ้างอิงไฟล์ขนาดใหญ่ และสร้างโปรเจกต์จากโฟลเดอร์ |
| **ภาษา** | UI หลายภาษารวมอังกฤษและไทย พร้อม `custom-i18n.json` ที่โหลดใหม่ได้ทันที ดู[เอกสาร](https://github.com/EEMEEMMEEx/agy-kit/tree/main/src/features/plugin/docs)สำหรับคู่มือเอเจนต์และชุดเสริม |
| **บัญชีและเครือข่าย** | สลับหลายบัญชีผ่านระบบเก็บข้อมูลรับรองของ OS, พร็อกซี HTTP/SOCKS5 แบบไม่ใช้ TUN พร้อมตรวจอัตโนมัติ, รองรับ SSH remote และ WSL2 |
| **ตัวแพตช์ เกตเวย์ และ Rust** | ตัวแพตช์ `app.asar` แบบ AST พร้อมสำรองที่ตรวจสอบได้ ตรวจพบการเปลี่ยนแปลงและย้อนกลับอัตโนมัติ; พร็อกซีและเกตเวย์ฟังเฉพาะ loopback; เอนจินแพตช์ schema 3; 10 `napi` crates ที่มี JS fallback |

> **ผู้ช่วย AI (ปิดเป็นค่าเริ่มต้น):** แปลความคิดและชื่อบทสนทนา, ทำนายเจตนาบนแถบพิมพ์, subagent ผ่าน MCP และผู้ให้บริการ OpenAI, OpenAI Responses, Anthropic และ Gemini

- **ความต้องการ:** Node.js `>= 22.13.0` (หรือ `agy-node`), Antigravity `2.33+` บน Windows, macOS, Linux หรือ WSL2
- **ติดตั้ง:** รันตัวติดตั้งหนึ่งบรรทัดด้านบน หรือ `.\install.ps1 --all` (Windows) / `./install.sh --all` (macOS / Linux / WSL2)
- **ตรวจสอบและตั้งค่า:** รัน `agy-kit doctor` และ `agy-kit init` แล้วเปิด Antigravity ใหม่ ตัวติดตั้งจะไม่ปิดหรือเปิด Antigravity เอง และการติดตั้งซ้ำจะเก็บค่าที่ตั้งไว้
- **สำรองและย้ายข้อมูล:** `agy-kit backup export --redact backup.json` และ `agy-kit migrate --dry-run` ก่อนย้ายข้อมูลรุ่นก่อน
