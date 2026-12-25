use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use regex::Regex;
use serde_json::{Value, json};

use crate::paths::{FileLock, KitPaths, find_repo_root, read_kit_version};

pub fn compare_semver(a: &str, b: &str) -> i32 {
    let parse = |raw: &str| -> [i64; 3] {
        let clean = raw
            .trim()
            .strip_prefix('v')
            .or_else(|| raw.trim().strip_prefix('V'))
            .unwrap_or(raw.trim());
        let core = clean.split('-').next().unwrap_or("");
        let mut parts = [0i64; 3];
        for (i, seg) in core.split('.').take(3).enumerate() {
            parts[i] = seg.parse::<i64>().unwrap_or(0);
        }
        parts
    };
    let pa = parse(a);
    let pb = parse(b);
    for i in 0..3 {
        if pa[i] != pb[i] {
            return if pa[i] > pb[i] { 1 } else { -1 };
        }
    }
    0
}

pub fn check_latest_release(repo: &str, current_version: &str) -> Value {
    let re = Regex::new(r"^[\w.-]+/[\w.-]+$").unwrap();
    if repo.is_empty() || !re.is_match(repo) {
        return json!({
            "checked": false,
            "reason": "repo-not-configured",
            "currentVersion": current_version,
        });
    }
    let url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(8))
        .build();
    match agent
        .get(&url)
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", &format!("agy-kit/{current_version}"))
        .call()
    {
        Ok(resp) => match resp.into_json::<Value>() {
            Ok(data) => {
                let raw_tag = data.get("tag_name").and_then(|v| v.as_str()).unwrap_or("");
                let latest = raw_tag
                    .strip_prefix('v')
                    .or_else(|| raw_tag.strip_prefix('V'))
                    .unwrap_or(raw_tag)
                    .to_string();
                if latest.is_empty() {
                    return json!({
                        "checked": false,
                        "reason": "invalid-release",
                        "currentVersion": current_version,
                    });
                }
                let update_available = compare_semver(&latest, current_version) > 0;
                json!({
                    "checked": true,
                    "repo": repo,
                    "currentVersion": current_version,
                    "latestVersion": latest,
                    "updateAvailable": update_available,
                    "releaseUrl": data.get("html_url").and_then(|v| v.as_str()).unwrap_or(""),
                })
            }
            Err(err) => json!({
                "checked": false,
                "reason": "invalid-release",
                "error": err.to_string(),
                "currentVersion": current_version,
            }),
        },
        Err(ureq::Error::Status(status, _)) => json!({
            "checked": false,
            "status": status,
            "reason": if status == 403 { "rate-limited" } else { "http-error" },
            "currentVersion": current_version,
        }),
        Err(err) => json!({
            "checked": false,
            "reason": "network-error",
            "error": err.to_string(),
            "currentVersion": current_version,
        }),
    }
}

#[derive(Debug, Clone)]
pub struct UpdateApplyOpts {
    pub dry_run: bool,
    pub json: bool,
    pub skip_patch: bool,
    pub skip_plugin: bool,
    pub skip_build: bool,
    pub skip_git: bool,
    pub remote: String,
    pub branch: String,
    pub repo: String,
    pub resources: String,
}

impl UpdateApplyOpts {
    pub fn parse(args: &[String]) -> Self {
        let mut opts = Self {
            dry_run: false,
            json: false,
            skip_patch: false,
            skip_plugin: false,
            skip_build: false,
            skip_git: false,
            remote: "origin".into(),
            branch: "main".into(),
            repo: env::var("AGY_KIT_REPO").unwrap_or_default(),
            resources: String::new(),
        };
        let mut i = 0;
        while i < args.len() {
            match args[i].as_str() {
                "--dry-run" => opts.dry_run = true,
                "--json" => opts.json = true,
                "--skip-patch" => opts.skip_patch = true,
                "--skip-plugin" => opts.skip_plugin = true,
                "--skip-build" => opts.skip_build = true,
                "--skip-git" => opts.skip_git = true,
                "--remote" if i + 1 < args.len() => {
                    opts.remote = args[i + 1].clone();
                    i += 1;
                }
                "--branch" if i + 1 < args.len() => {
                    opts.branch = args[i + 1].clone();
                    i += 1;
                }
                "--repo" if i + 1 < args.len() => {
                    opts.repo = args[i + 1].clone();
                    i += 1;
                }
                "--resources" if i + 1 < args.len() => {
                    opts.resources = args[i + 1].clone();
                    i += 1;
                }
                _ => {}
            }
            i += 1;
        }
        opts
    }
}

struct PlanStep {
    id: &'static str,
    cmd: String,
    args: Vec<String>,
    cwd: PathBuf,
}

fn run_step(step: &PlanStep) -> i32 {
    #[cfg(windows)]
    let status = if step.cmd == "npm" {
        Command::new("cmd")
            .args(["/d", "/s", "/c", "npm"])
            .args(&step.args)
            .current_dir(&step.cwd)
            .stdin(Stdio::inherit())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit())
            .status()
    } else {
        Command::new(&step.cmd)
            .args(&step.args)
            .current_dir(&step.cwd)
            .stdin(Stdio::inherit())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit())
            .status()
    };
    #[cfg(not(windows))]
    let status = Command::new(&step.cmd)
        .args(&step.args)
        .current_dir(&step.cwd)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status();
    match status {
        Ok(s) => s.code().unwrap_or(1),
        Err(err) => {
            eprintln!("[ERROR] Failed running {} {}: {err}", step.cmd, step.id);
            1
        }
    }
}

pub fn apply_kit_update(paths: &KitPaths, opts: &UpdateApplyOpts, root_override: Option<&Path>) -> (i32, Value) {
    let root_dir = root_override
        .map(Path::to_path_buf)
        .or_else(find_repo_root)
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let current_version = read_kit_version(Some(&root_dir));
    let release = if !opts.repo.is_empty() {
        check_latest_release(&opts.repo, &current_version)
    } else {
        Value::Null
    };
    let node_bin = env::var("NODE").unwrap_or_else(|_| "node".into());
    let has_git_dir = root_dir.join(".git").exists();
    let patcher_dir = root_dir.join("packages").join("patcher");
    let plugin_dir = root_dir.join("packages").join("plugin");

    let mut plan = Vec::new();
    if !opts.skip_patch {
        let mut args = vec![
            patcher_dir.join("scripts").join("deploy.mjs").to_string_lossy().into_owned(),
            "--restore".into(),
        ];
        if !opts.resources.is_empty() {
            args.push("--resources".into());
            args.push(opts.resources.clone());
        }
        plan.push(PlanStep {
            id: "patch-restore",
            cmd: node_bin.clone(),
            args,
            cwd: patcher_dir.clone(),
        });
    }
    if !opts.skip_git && has_git_dir {
        plan.push(PlanStep {
            id: "git-update",
            cmd: "git".into(),
            args: vec!["pull".into(), "--ff-only".into(), opts.remote.clone(), opts.branch.clone()],
            cwd: root_dir.clone(),
        });
    }
    if !opts.skip_build {
        plan.push(PlanStep {
            id: "build",
            cmd: "npm".into(),
            args: vec!["run".into(), "build".into()],
            cwd: root_dir.clone(),
        });
    }
    if !opts.skip_plugin {
        plan.push(PlanStep {
            id: "plugin-install",
            cmd: node_bin.clone(),
            args: vec![plugin_dir.join("scripts").join("install.mjs").to_string_lossy().into_owned()],
            cwd: plugin_dir,
        });
    }
    if !opts.skip_patch {
        let mut args = vec![patcher_dir.join("scripts").join("deploy.mjs").to_string_lossy().into_owned()];
        if !opts.resources.is_empty() {
            args.push("--resources".into());
            args.push(opts.resources.clone());
        }
        plan.push(PlanStep {
            id: "patch-apply",
            cmd: node_bin,
            args,
            cwd: patcher_dir,
        });
    }

    if opts.dry_run {
        let steps: Vec<Value> = plan.iter().map(|s| json!({ "id": s.id, "status": "planned" })).collect();
        let res = json!({
            "ok": true,
            "dryRun": true,
            "currentVersion": current_version,
            "release": release,
            "steps": steps,
        });
        return (0, res);
    }

    let _lock = match FileLock::acquire(&paths.patch_lock_file, "agy-kit-update") {
        Ok(l) => l,
        Err(err) => {
            return (
                1,
                json!({
                    "ok": false,
                    "dryRun": false,
                    "currentVersion": current_version,
                    "release": release,
                    "failedStep": "lock",
                    "error": err,
                    "steps": [],
                }),
            );
        }
    };

    let mut results = Vec::new();
    for step in &plan {
        let code = run_step(step);
        results.push(json!({
            "id": step.id,
            "status": if code == 0 { "ok" } else { "failed" },
            "exitCode": code,
        }));
        if code != 0 {
            return (
                1,
                json!({
                    "ok": false,
                    "dryRun": false,
                    "currentVersion": current_version,
                    "release": release,
                    "failedStep": step.id,
                    "steps": results,
                }),
            );
        }
    }

    let updated_version = read_kit_version(Some(&root_dir));
    (
        0,
        json!({
            "ok": true,
            "dryRun": false,
            "currentVersion": current_version,
            "updatedVersion": updated_version,
            "release": release,
            "steps": results,
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_and_plans_dry_run_without_locking() {
        assert_eq!(compare_semver("1.40.0", "1.39.0"), 1);
        assert_eq!(compare_semver("v1.39.0", "1.39.0"), 0);
        assert_eq!(compare_semver("1.38.9", "1.39.0"), -1);

        let tmp = tempfile::tempdir().unwrap();
        let paths = KitPaths::from_home(tmp.path(), None);
        let opts = UpdateApplyOpts::parse(&["--dry-run".into(), "--skip-git".into()]);
        let (code, val) = apply_kit_update(&paths, &opts, Some(tmp.path()));
        assert_eq!(code, 0);
        assert_eq!(val["dryRun"], true);
        assert!(!paths.patch_lock_file.exists());
    }
}
