<div align="center">
  <h1>Agy Kit</h1>
  <p><strong>Unified Antigravity toolkit: native plugin UI, control-center sidecar, local proxy, Electron app.asar patcher, and optional model gateway.</strong></p>
  <!-- plugin-badges:start -->
  <!-- plugin-badges:end -->
  <p><strong>English</strong> | <a href="#ภาษาไทย">ไทย</a></p>
</div>

Agy Kit (plugin id `agy-powertools`) brings the plugin UI, sidecar services, patcher, proxy, and model gateway into one toolkit with one CLI, one design system, and one release pipeline. It replaces the legacy `agy-powertools` and `antigravity-add-model` projects.

## Features

- **Native plugin UI**: attaches to Antigravity over the local debugging interface and adds a sidebar control center, context and speed telemetry, dual-ring quota indicators, compact layout, stage updates, full-text search, session branching, inline message editing, and task-progress overview panels.
- **Usage dashboard and control-center sidecar**: combines Desktop and `agy` CLI usage with a 53-week heatmap, request and cache-anomaly views, cached quota samples, currency conversion, pricing management, and optional shared-folder or SSH multi-device sync without syncing chat bodies.
- **Language support**: the plugin UI and localization packs cover multiple interface languages, including English and Thai, with a hot-reloadable `custom-i18n.json` override file. See [docs](https://github.com/EEMEEMMEEx/agy-kit/tree/main/packages/plugin/docs) for agent guides and optional language packs.
- **Session tools and input helpers**: fork conversations with full history, edit messages in place, search message bodies and code blocks, attach long pasted text as `.txt`, convert large drops to file mentions, and create projects from dropped folders.
- **Accounts, proxy, and network**: optional multi-account switching backed by OS credential vaults, a no-TUN HTTP/SOCKS5 proxy with auto-detection, SSH remote and WSL2 support, and Windows, macOS, and Linux launchers.
- **AI assistants (off by default)**: thinking-block translation, new-conversation title translation, composer Tab intent prediction, local Codex or custom-provider subagents over MCP, and custom OpenAI, OpenAI Responses, Anthropic, and Gemini providers.
- **Unified CLI and installer**: `agy-kit init`, `install`, `uninstall`, `plugin`, `patch`, `gateway`, `proxy`, `ide`, `mcp`, `doctor`, `config`, `backup`, `update`, and `migrate`, with the plugin packaged into a verified installation bundle.
- **Patcher, proxy, and gateway components**: the optional patcher updates Electron `app.asar` and the language server with a verified original backup and automatic rollback on failure; the local proxy and optional model gateway run with loopback-only listeners by default and include their own dashboards.
- **Rust-accelerated hot paths**: gated N-API crates accelerate gateway and patcher hot paths while keeping JavaScript fallbacks available.

## Requirements

- Node.js `>= 22.13.0` or Antigravity's bundled runtime (`agy-node`).
- Antigravity 2.33 or newer (verified with 2.40.x on Windows).
- Windows, macOS, Linux, or WSL2.

## Installation

From a local clone:

```powershell
# Windows (PowerShell)
.\install.ps1 --all
```

```sh
# macOS / Linux / WSL2
./install.sh --all
```

Or run the one-line installer from [GitHub Releases](https://github.com/EEMEEMMEEx/agy-kit/releases). Reinstalling keeps saved settings and does not close Antigravity; reopen Antigravity after installing so the updated plugin files and overview are loaded.

## CLI reference

| Command | Purpose |
| :--- | :--- |
| `agy-kit init` | First-time setup wizard |
| `agy-kit install` | Install plugin, patcher, or gateway components |
| `agy-kit uninstall` | Remove components and restore the patcher backup |
| `agy-kit plugin <install\|uninstall\|status\|sync\|preview\|fork-session>` | Manage the Antigravity plugin and sidecar |
| `agy-kit patch <apply\|check\|restore>` | Patch, inspect, or restore Electron `app.asar` and language server files |
| `agy-kit gateway <setup\|start\|stop\|status>` | Manage the optional model routing gateway |
| `agy-kit proxy <start\|stop\|status>` | Manage the local desktop proxy |
| `agy-kit ide <check\|apply\|restore\|status\|launch\|mcp>` | Configure IDE integration |
| `agy-kit doctor [--repair]` | Run unified diagnostics |
| `agy-kit backup <export\|import>` | Back up or restore configuration |
| `agy-kit update <check\|prepare\|apply>` | Preflight or apply an upgrade |
| `agy-kit migrate` | Migrate legacy `agy-powertools` or `antigravity-add-model` installs |

## Configuration and paths

| Path | Purpose |
| :--- | :--- |
| `~/.gemini/config/plugins/agy-powertools/` | Installed plugin files, including this overview |
| `~/.gemini/antigravity/plugin_data/agy-powertools/` | Saved settings, account metadata, quota samples, and caches |
| `~/.gemini/antigravity/sidecar_data/agy-powertools/` | Sidecar runtime data |

## ภาษาไทย

**Agy Kit** คือชุดเครื่องมือรวมสำหรับ Antigravity ประกอบด้วย UI ปลั๊กอินแบบเนทีฟ, sidecar ศูนย์ควบคุม, พร็อกซีในเครื่อง, ตัวแพตช์ Electron `app.asar` และโมเดลเกตเวย์แบบเลือกเปิดใช้

- **UI ปลั๊กอิน**: แผงควบคุมด้านข้าง, สถิติบริบทและความเร็ว, โควตา, เลย์เอาต์กระชับ, ค้นหาเต็มข้อความ, แตกเซสชัน, แก้ไขข้อความ และแผงความคืบหน้าของงาน
- **แดชบอร์ดการใช้งาน**: รวมการใช้งานจาก Desktop และ `agy` CLI พร้อมฮีตแมป 53 สัปดาห์, ตรวจสอบคำขอและแคช, แปลงสกุลเงิน และซิงก์หลายอุปกรณ์ผ่านโฟลเดอร์หรือ SSH โดยไม่ซิงก์เนื้อหาแชต
- **ภาษา**: รองรับหลายภาษารวมถึงอังกฤษและไทย พร้อมไฟล์ `custom-i18n.json` สำหรับกำหนดคำแปลเอง
- **เครื่องมือเซสชันและอินพุต**: แตกบทสนทนา, แก้ไขข้อความ, แนบข้อความยาวเป็นไฟล์ `.txt` และสร้างโปรเจกต์จากการลากโฟลเดอร์
- **บัญชีและเครือข่าย**: สลับหลายบัญชีผ่านระบบเก็บข้อมูลรับรองของ OS, พร็อกซี HTTP/SOCKS5 แบบไม่ต้องใช้ TUN, SSH และ WSL2
- **ผู้ช่วย AI (ปิดเป็นค่าเริ่มต้น)**: แปลงความคิด, แปลงชื่อบทสนทนา, แนะนำข้อความต่อ, subagent ผ่าน MCP และผู้ให้บริการโมเดลแบบกำหนดเอง
- **CLI และตัวติดตั้ง**: คำสั่ง `agy-kit` ครบสำหรับติดตั้ง ถอน แพตช์ เกตเวย์ พร็อกซี สำรองข้อมูล อัปเดต และย้ายข้อมูลจากเวอร์ชันเดิม
- **ความปลอดภัย**: ตัวแพตช์เก็บสำเนาสำรองที่ตรวจสอบได้และย้อนกลับอัตโนมัติเมื่อล้มเหลว, พร็อกซีและเกตเวย์ฟังเฉพาะ loopback โดยค่าเริ่มต้น

ต้องใช้ Node.js `>= 22.13.0` (หรือ runtime ที่มากับ Antigravity) และ Antigravity 2.33 ขึ้นไป บน Windows, macOS, Linux หรือ WSL2

ติดตั้งจากโฟลเดอร์โปรเจกต์ด้วย `.\install.ps1 --all` บน Windows หรือ `./install.sh --all` บน macOS, Linux, WSL2 แล้วเปิด Antigravity ใหม่เพื่อโหลดไฟล์ปลั๊กอินและหน้าภาพรวมที่อัปเดต
