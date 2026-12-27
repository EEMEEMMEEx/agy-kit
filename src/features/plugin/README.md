<div align="center">
  <!-- plugin-badges:start -->
  <!-- plugin-badges:end -->
  <p><strong>English</strong> | <a href="#ภาษาไทย">ไทย</a> | <a href="#quick-start">Quick Start</a> | <a href="#cli-reference">CLI</a> | <a href="#paths">Paths</a></p>
</div>

---

All-in-one Antigravity toolkit (plugin id `agy-powertools`) unifying the native plugin UI, sidecar services, patcher, local proxy, and optional model gateway under one CLI. Replaces legacy `agy-powertools` and `antigravity-add-model`.

## Features

| Area | Highlights |
| :--- | :--- |
| **Native Plugin UI** | Sidebar control center, context and speed telemetry, dual-ring quota gauges, compact layout, stage updates, and task-progress overview panels. |
| **Usage Dashboard** | Desktop and `agy` CLI usage combined with a 53-week heatmap, request and cache-anomaly views, quota samples, pricing, currency conversion, and optional shared-folder or SSH sync (no chat bodies synced). |
| **Session Tools** | Full-history session branching, inline message editing, full-text message and code search, long-paste `.txt` attachments, file mentions for large drops, and folder-to-project creation. |
| **Languages** | Multi-language UI including English and Thai, plus hot-reloadable `custom-i18n.json` overrides. See [docs](https://github.com/EEMEEMMEEx/agy-kit/tree/main/packages/plugin/docs) for agent guides and optional packs. |
| **Accounts and Network** | Optional multi-account switching via OS credential vaults, no-TUN HTTP/SOCKS5 proxy with auto-detection, SSH remote and WSL2 support, and cross-platform launchers. |
| **Patcher, Gateway, Rust** | Optional `app.asar` patcher with verified backup and rollback, loopback-only proxy and model gateway dashboards, and N-API Rust acceleration with JS fallbacks. |

> **AI assistants (off by default):** thinking and title translation, composer Tab intent prediction, local Codex or custom-provider MCP subagents, and OpenAI, OpenAI Responses, Anthropic, and Gemini providers.

## Requirements

- Node.js `>= 22.13.0` (or Antigravity's bundled `agy-node` runtime)
- Antigravity `2.33+` (verified through `2.43.1` on Windows)
- Windows, macOS, Linux, or WSL2

## Quick Start

```powershell
# Windows (PowerShell)
.\install.ps1 --all
```

```sh
# macOS / Linux / WSL2
./install.sh --all
```

Or use the one-line installer from [GitHub Releases](https://github.com/EEMEEMMEEx/agy-kit/releases). Reinstalling keeps saved settings and does not close Antigravity; reopen Antigravity after installing to reload updated files and this overview.

## CLI Reference

| Command | Purpose |
| :--- | :--- |
| `agy-kit init` | First-time setup wizard |
| `agy-kit install` / `uninstall` | Install or remove plugin, patcher, or gateway |
| `agy-kit plugin` | Manage plugin and sidecar (`install`, `uninstall`, `status`, `sync`, `preview`, `fork-session`) |
| `agy-kit patch` | Patch, verify, or restore `app.asar` (`apply`, `check`, `restore`, `reapply`, `self-test`, `compat`) |
| `agy-kit gateway` | Manage optional model routing gateway (`setup`, `start`, `stop`, `status`) |
| `agy-kit proxy` | Manage local desktop proxy (`start`, `stop`, `status`) |
| `agy-kit ide` | Configure IDE integration (`check`, `apply`, `restore`, `status`, `launch`, `mcp`) |
| `agy-kit doctor --repair` | Run unified diagnostics and safe repair |
| `agy-kit backup` | Export or import configuration (`export`, `import`) |
| `agy-kit update` | Preflight or apply an upgrade (`check`, `prepare`, `apply`) |
| `agy-kit migrate` | Migrate legacy `agy-powertools` or `antigravity-add-model` installs |

## Paths

| Path | Purpose |
| :--- | :--- |
| `~/.gemini/config/plugins/agy-powertools/` | Installed plugin files, including this overview |
| `~/.gemini/antigravity/plugin_data/agy-powertools/` | Saved settings, account metadata, quota samples, and caches |
| `~/.gemini/antigravity/sidecar_data/agy-powertools/` | Sidecar runtime data |

---

## ภาษาไทย

ชุดเครื่องมือรวมสำหรับ Antigravity (plugin id `agy-powertools`) รวม UI ปลั๊กอิน, sidecar ศูนย์ควบคุม, พร็อกซีในเครื่อง, ตัวแพตช์ `app.asar` และโมเดลเกตเวย์แบบเลือกเปิดใช้ไว้ใน CLI เดียว

| หมวด | ความสามารถหลัก |
| :--- | :--- |
| **UI ปลั๊กอิน** | แผงควบคุมด้านข้าง, สถิติบริบทและความเร็ว, โควตา, เลย์เอาต์กระชับ และแผงความคืบหน้าของงาน |
| **แดชบอร์ดการใช้งาน** | รวมข้อมูล Desktop และ `agy` CLI พร้อมฮีตแมป 53 สัปดาห์, ตรวจคำขอและแคช, แปลงสกุลเงิน และซิงก์ผ่านโฟลเดอร์หรือ SSH (ไม่ซิงก์เนื้อหาแชต) |
| **เซสชันและอินพุต** | แตกบทสนทนา, แก้ไขข้อความ, ค้นหาเต็มข้อความ, แนบข้อความยาวเป็น `.txt` และสร้างโปรเจกต์จากการลากโฟลเดอร์ |
| **ภาษา** | รองรับหลายภาษารวมอังกฤษและไทย พร้อม `custom-i18n.json` สำหรับปรับคำแปลเอง |
| **บัญชีและเครือข่าย** | สลับหลายบัญชีผ่านระบบเก็บข้อมูลรับรองของ OS, พร็อกซี HTTP/SOCKS5 แบบไม่ใช้ TUN, SSH และ WSL2 |
| **ความปลอดภัยและ CLI** | สำรองข้อมูลที่ตรวจสอบได้พร้อมย้อนกลับอัตโนมัติ, พร็อกซีและเกตเวย์ฟังเฉพาะ loopback และคำสั่ง `agy-kit` ครบทุกขั้นตอน |

> **ผู้ช่วย AI (ปิดเป็นค่าเริ่มต้น):** แปลความคิดและชื่อบทสนทนา, ทำนายข้อความต่อ, subagent ผ่าน MCP และผู้ให้บริการโมเดลแบบกำหนดเอง

- **ความต้องการ:** Node.js `>= 22.13.0` (หรือ `agy-node`), Antigravity `2.33+` บน Windows, macOS, Linux หรือ WSL2
- **ติดตั้ง:** รัน `.\install.ps1 --all` (Windows) หรือ `./install.sh --all` (macOS / Linux / WSL2) แล้วเปิด Antigravity ใหม่เพื่อโหลดข้อมูลล่าสุด
