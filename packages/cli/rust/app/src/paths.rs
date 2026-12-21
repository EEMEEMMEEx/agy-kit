use std::env;
use std::path::PathBuf;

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
        let config_root = home.join(".gemini").join("config");
        let plugin_dir = config_root.join("plugins").join("agy-kit");
        let plugin_data_dir = app_data_dir.join("plugin_data").join("agy-kit");
        let config_file = config_root.join("config.json");
        let patch_lock_file = app_data_dir.join("agy-kit-patch.lock");
        let gateway_data_dir = env::var("AG_GATEWAY_DATA_DIR")
            .ok()
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| app_data_dir.join("gateway"));
        let patcher_state_home = resolve_patcher_state_home(&home);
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

fn resolve_patcher_state_home(home: &std::path::Path) -> PathBuf {
    if let Ok(explicit) = env::var("ANTIGRAVITY_ADDON_STATE_DIR")
        && !explicit.is_empty()
    {
        return PathBuf::from(explicit);
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = env::var("LOCALAPPDATA")
            && !local.is_empty()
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
        {
            return PathBuf::from(xdg).join("antigravity-add-model");
        }
        home.join(".local")
            .join("state")
            .join("antigravity-add-model")
    }
}

pub fn is_lock_active(lock_path: &std::path::Path) -> bool {
    lock_path.exists()
}
