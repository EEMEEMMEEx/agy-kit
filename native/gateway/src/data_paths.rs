use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::assets::default_config_asset;

#[derive(Debug, Clone)]
pub struct DataPaths {
    pub user_data_dir: PathBuf,
    pub db_dir: PathBuf,
    pub db_path: PathBuf,
    pub certs_dir: PathBuf,
    pub cert_file: PathBuf,
    pub key_file: PathBuf,
    pub logs_dir: PathBuf,
    pub env_path: PathBuf,
    pub runtime_path: PathBuf,
}

impl DataPaths {
    pub fn from_root(root: impl Into<PathBuf>) -> Self {
        let user_data_dir = root.into();
        let db_dir = user_data_dir.join("data");
        let db_path = db_dir.join("gateway.db");
        let certs_dir = user_data_dir.join("certs");
        let cert_file = certs_dir.join("cert.pem");
        let key_file = certs_dir.join("key.pem");
        let logs_dir = user_data_dir.join("logs");
        let env_path = user_data_dir.join(".env");
        let runtime_path = user_data_dir.join("runtime.json");
        Self {
            user_data_dir,
            db_dir,
            db_path,
            certs_dir,
            cert_file,
            key_file,
            logs_dir,
            env_path,
            runtime_path,
        }
    }

    pub fn from_env() -> Self {
        let root = match env::var("AGY_KIT_GATEWAY_DATA_DIR") {
            Ok(v) if !v.is_empty() => PathBuf::from(v),
            _ => dirs::home_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join(".gemini")
                .join("antigravity")
                .join("gateway"),
        };
        Self::from_root(root)
    }

    pub fn ensure_dirs(&self) -> std::io::Result<()> {
        for dir in [&self.user_data_dir, &self.db_dir, &self.logs_dir] {
            create_private_dir(dir)?;
        }
        Ok(())
    }

    /// Mirrors `dataFile(name)`: seeds embedded default JSON exclusively if missing.
    pub fn data_file(&self, name: &str) -> std::io::Result<PathBuf> {
        create_private_dir(&self.user_data_dir)?;
        let target = self.user_data_dir.join(name);
        if !target.exists()
            && let Some(content) = default_config_asset(name)
        {
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
            {
                Ok(mut file) => {
                    file.write_all(content.as_bytes())?;
                    set_private_file_mode(&target);
                }
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(err) => return Err(err),
            }
        }
        Ok(target)
    }
}

pub fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

pub fn set_private_file_mode(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    let _ = path;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_defaults_without_overwriting_existing_files() {
        let dir = std::env::temp_dir().join(format!("agy-gw-paths-{}", uuid::Uuid::new_v4()));
        let paths = DataPaths::from_root(&dir);
        paths.ensure_dirs().unwrap();
        let models = paths.data_file("models.json").unwrap();
        assert!(models.is_file());
        fs::write(&models, r#"{"custom":true}"#).unwrap();
        let models_again = paths.data_file("models.json").unwrap();
        assert_eq!(
            fs::read_to_string(models_again).unwrap(),
            r#"{"custom":true}"#
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
