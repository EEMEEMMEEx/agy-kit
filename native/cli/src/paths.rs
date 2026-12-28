use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde_json::{Value, json};

#[derive(Debug, Clone)]
pub struct KitPaths {
    pub app_data_dir: PathBuf,
    pub plugin_dir: PathBuf,
    pub plugin_data_dir: PathBuf,
    pub config_file: PathBuf,
    pub patch_lock_file: PathBuf,
    pub gateway_data_dir: PathBuf,
    pub patcher_state_home: PathBuf,
    pub legacy_powertools_dir: PathBuf,
    pub legacy_powertools_data_dir: PathBuf,
}

impl KitPaths {
    pub fn from_env() -> Self {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let app_data_dir = env::var("ANTIGRAVITY_APP_DATA_DIR")
            .ok()
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".gemini").join("antigravity"));
        let gateway_data_dir = env::var("AG_GATEWAY_DATA_DIR")
            .ok()
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| app_data_dir.join("gateway"));
        let patcher_state_home = resolve_patcher_state_home(&home, None);
        Self::build(&home, app_data_dir, gateway_data_dir, patcher_state_home)
    }

    /// Build paths pinned to an explicit `--home` (clears app/gateway env overrides to match Node CLI).
    pub fn from_home(home: &Path, state_dir_override: Option<&Path>) -> Self {
        let app_data_dir = home.join(".gemini").join("antigravity");
        let gateway_data_dir = app_data_dir.join("gateway");
        let patcher_state_home = resolve_patcher_state_home(home, state_dir_override);
        Self::build(home, app_data_dir, gateway_data_dir, patcher_state_home)
    }

    pub fn with_state_dir(mut self, state_dir: &Path) -> Self {
        self.patcher_state_home = state_dir.to_path_buf();
        self
    }

    fn build(
        home: &Path,
        app_data_dir: PathBuf,
        gateway_data_dir: PathBuf,
        patcher_state_home: PathBuf,
    ) -> Self {
        let config_root = home.join(".gemini").join("config");
        let plugin_dir = config_root.join("plugins").join("agy-kit");
        let plugin_data_dir = app_data_dir.join("plugin_data").join("agy-kit");
        let config_file = config_root.join("config.json");
        let patch_lock_file = app_data_dir.join("agy-kit-patch.lock");
        let legacy_powertools_dir = config_root.join("plugins").join("agy-powertools");
        let legacy_powertools_data_dir = app_data_dir.join("plugin_data").join("agy-powertools");
        Self {
            app_data_dir,
            plugin_dir,
            plugin_data_dir,
            config_file,
            patch_lock_file,
            gateway_data_dir,
            patcher_state_home,
            legacy_powertools_dir,
            legacy_powertools_data_dir,
        }
    }

    pub fn dev_tools_port_file(&self) -> PathBuf {
        self.app_data_dir.join("DevToolsActivePort")
    }
}

fn resolve_patcher_state_home(home: &Path, explicit_override: Option<&Path>) -> PathBuf {
    if let Some(ov) = explicit_override
        && !ov.as_os_str().is_empty()
    {
        return ov.to_path_buf();
    }
    if let Ok(explicit) = env::var("ANTIGRAVITY_ADDON_STATE_DIR")
        && !explicit.is_empty()
    {
        return PathBuf::from(explicit);
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = env::var("LOCALAPPDATA")
            && !local.is_empty()
            && dirs::home_dir().as_deref() == Some(home)
        {
            return PathBuf::from(local).join("antigravity-add-model");
        }
        home.join("AppData")
            .join("Local")
            .join("antigravity-add-model")
    }
    #[cfg(target_os = "macos")]
    {
        home.join("Library")
            .join("Application Support")
            .join("antigravity-add-model")
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Ok(xdg) = env::var("XDG_STATE_HOME")
            && !xdg.is_empty()
            && dirs::home_dir().as_deref() == Some(home)
        {
            return PathBuf::from(xdg).join("antigravity-add-model");
        }
        home.join(".local")
            .join("state")
            .join("antigravity-add-model")
    }
}

pub fn find_node_cli() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("AGY_KIT_NODE_CLI") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(exe) = env::current_exe()
        && let Some(exe_dir) = exe.parent()
    {
        let candidates = [
            exe_dir.join("../../bin/agy-kit.mjs"),
            exe_dir.join("../../../bin/agy-kit.mjs"),
            exe_dir.join("../../../../bin/agy-kit.mjs"),
            exe_dir.join("../../../../../bin/agy-kit.mjs"),
            exe_dir.join("../../../../../packages/cli/bin/agy-kit.mjs"),
        ];
        if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
            return Some(found);
        }
    }
    let candidates = [
        PathBuf::from("bin/agy-kit.mjs"),
        PathBuf::from("packages/cli/bin/agy-kit.mjs"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

pub fn find_repo_root() -> Option<PathBuf> {
    if let Some(cli) = find_node_cli()
        && let Ok(canon) = fs::canonicalize(cli)
    {
        // Support both root bin/agy-kit.mjs (2 parents up) and legacy packages/cli/bin/agy-kit.mjs (4 parents up)
        for depth in [2usize, 4usize] {
            if let Some(root) = canon.ancestors().nth(depth)
                && root.join("package.json").is_file()
            {
                return Some(root.to_path_buf());
            }
        }
    }
    if let Ok(cwd) = env::current_dir()
        && cwd.join("package.json").is_file()
        && (cwd.join("src").join("cli").is_dir() || cwd.join("packages").join("cli").is_dir())
    {
        return Some(cwd);
    }
    None
}

/// Read version dynamically from root `package.json` so `update apply` sees changes after `git pull`.
pub fn read_kit_version(root_dir: Option<&Path>) -> String {
    let candidate = root_dir
        .map(|r| r.join("package.json"))
        .or_else(|| find_repo_root().map(|r| r.join("package.json")));
    if let Some(pkg_path) = candidate
        && let Ok(raw) = fs::read_to_string(pkg_path)
        && let Ok(val) = serde_json::from_str::<Value>(&raw)
        && let Some(ver) = val.get("version").and_then(|v| v.as_str())
        && !ver.trim().is_empty()
    {
        return ver.trim().to_string();
    }
    env!("CARGO_PKG_VERSION").to_string()
}

pub fn is_lock_active(lock_path: &Path) -> bool {
    if !lock_path.exists() {
        return false;
    }
    let Ok(raw) = fs::read_to_string(lock_path) else {
        return true;
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
        return true;
    };
    if let Some(pid) = parsed.get("pid").and_then(|v| v.as_u64()) {
        return is_pid_alive(pid as u32);
    }
    true
}

#[cfg(unix)]
fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    Path::new(&format!("/proc/{pid}")).exists()
        || std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .map(|s| s.success())
            .unwrap_or(true)
}

#[cfg(windows)]
fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let filter = format!("PID eq {pid}");
    std::process::Command::new("tasklist")
        .args(["/FI", &filter, "/FO", "CSV", "/NH"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains(&format!("\"{pid}\"")))
        .unwrap_or(true)
}

#[cfg(not(any(unix, windows)))]
fn is_pid_alive(_pid: u32) -> bool {
    true
}

pub struct FileLock {
    path: PathBuf,
    owned: bool,
}

impl FileLock {
    pub fn acquire(path: &Path, purpose: &str) -> Result<Self, String> {
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent).map_err(|e| format!("Failed creating lock dir: {e}"))?;
        }
        if is_lock_active(path) {
            return Err(format!("Lock is already held: {}", path.display()));
        }
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|e| format!("Failed acquiring lock {}: {e}", path.display()))?;
        let body = json!({
            "pid": std::process::id(),
            "purpose": purpose,
            "createdAt": Utc::now().to_rfc3339(),
        });
        file.write_all(body.to_string().as_bytes())
            .map_err(|e| format!("Failed writing lock {}: {e}", path.display()))?;
        Ok(Self {
            path: path.to_path_buf(),
            owned: true,
        })
    }

}

impl Drop for FileLock {
    fn drop(&mut self) {
        if self.owned {
            let _ = fs::remove_file(&self.path);
            self.owned = false;
        }
    }
}

pub fn write_atomic_restricted(path: &Path, content: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|e| format!("Failed creating dir {}: {e}", parent.display()))?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Failed creating temp file in {}: {e}", parent.display()))?;
    tmp.write_all(content.as_bytes())
        .map_err(|e| format!("Failed writing temp file: {e}"))?;
    tmp.flush()
        .map_err(|e| format!("Failed flushing temp file: {e}"))?;
    tmp.persist(path)
        .map_err(|e| format!("Failed persisting {}: {}", path.display(), e.error))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}
