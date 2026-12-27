use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AsarEntry {
    pub path: String,
    pub size: u64,
    pub offset: Option<u64>,
    pub unpacked: bool,
}

#[derive(Debug, Clone)]
pub struct AsarArchive {
    pub header: Value,
    pub data_offset: u64,
}

fn read_u32_le(bytes: &[u8]) -> Result<u32, String> {
    let arr: [u8; 4] = bytes
        .try_into()
        .map_err(|_| "Truncated ASAR pickle header".to_string())?;
    Ok(u32::from_le_bytes(arr))
}

fn to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    to_hex(&hasher.finalize())
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file =
        File::open(path).map_err(|e| format!("Failed to open {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(to_hex(&hasher.finalize()))
}

pub fn read_archive(asar_path: &Path) -> Result<AsarArchive, String> {
    let mut file = File::open(asar_path)
        .map_err(|e| format!("Failed to open {}: {e}", asar_path.display()))?;
    let mut preamble = [0u8; 16];
    file.read_exact(&mut preamble)
        .map_err(|e| format!("Invalid ASAR header: {e}"))?;

    let size_pickle_len = read_u32_le(&preamble[0..4])?;
    let header_pickle_size = read_u32_le(&preamble[4..8])? as u64;
    let json_str_len = read_u32_le(&preamble[12..16])? as usize;

    if size_pickle_len != 4 {
        return Err(format!(
            "Unsupported ASAR size pickle length: {size_pickle_len}"
        ));
    }
    if json_str_len > 64 * 1024 * 1024 {
        return Err("ASAR header exceeds 64 MB safety limit".into());
    }

    let mut json_buf = vec![0u8; json_str_len];
    file.read_exact(&mut json_buf)
        .map_err(|e| format!("Failed to read ASAR JSON header: {e}"))?;
    let header: Value = serde_json::from_slice(&json_buf)
        .map_err(|e| format!("Failed to parse ASAR JSON header: {e}"))?;

    Ok(AsarArchive {
        header,
        data_offset: 8 + header_pickle_size,
    })
}

fn collect_entries(node: &Value, prefix: &str, out: &mut Vec<AsarEntry>) {
    let Some(files) = node.get("files").and_then(|v| v.as_object()) else {
        return;
    };
    for (name, child) in files {
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if child.get("files").is_some() {
            collect_entries(child, &rel, out);
        } else {
            let size = child.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            let unpacked = child
                .get("unpacked")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let offset = child
                .get("offset")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<u64>().ok());
            out.push(AsarEntry {
                path: rel,
                size,
                offset,
                unpacked,
            });
        }
    }
}

pub fn list_entries(asar_path: &Path) -> Result<Vec<AsarEntry>, String> {
    let archive = read_archive(asar_path)?;
    let mut entries = Vec::new();
    collect_entries(&archive.header, "", &mut entries);
    Ok(entries)
}

fn lookup_node<'a>(header: &'a Value, rel_path: &str) -> Option<&'a Value> {
    let mut cur = header;
    for seg in rel_path
        .replace('\\', "/")
        .split('/')
        .filter(|s| !s.is_empty())
    {
        cur = cur.get("files")?.get(seg)?;
    }
    Some(cur)
}

pub fn read_file_bytes(asar_path: &Path, rel_path: &str) -> Result<Vec<u8>, String> {
    let normalized = rel_path.replace('\\', "/");
    if normalized.split('/').any(|seg| seg == "..") {
        return Err("Refusing path traversal inside ASAR archive".into());
    }
    let archive = read_archive(asar_path)?;
    let node = lookup_node(&archive.header, &normalized)
        .ok_or_else(|| format!("Entry not found in ASAR: {normalized}"))?;
    let unpacked = node
        .get("unpacked")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if unpacked {
        let unpacked_path = PathBuf::from(format!("{}.unpacked", asar_path.display()))
            .join(normalized.replace('/', std::path::MAIN_SEPARATOR_STR));
        return fs::read(&unpacked_path).map_err(|e| {
            format!(
                "Failed to read unpacked entry {}: {e}",
                unpacked_path.display()
            )
        });
    }
    let offset = node
        .get("offset")
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<u64>().ok())
        .ok_or_else(|| format!("Missing offset for packed entry: {normalized}"))?;
    let size = node
        .get("size")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| format!("Missing size for packed entry: {normalized}"))?;
    let mut file = File::open(asar_path)
        .map_err(|e| format!("Failed to open {}: {e}", asar_path.display()))?;
    file.seek(SeekFrom::Start(archive.data_offset + offset))
        .map_err(|e| format!("Failed to seek in ASAR: {e}"))?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf)
        .map_err(|e| format!("Failed to read packed entry {normalized}: {e}"))?;
    Ok(buf)
}

fn build_tree(
    dir: &Path,
    rel_prefix: &str,
    unpacked_entries: &BTreeSet<String>,
    offset_cursor: &mut u64,
    payload: &mut Vec<u8>,
    unpacked_root: &Path,
) -> Result<Value, String> {
    let mut files_map = Map::new();
    let mut names: Vec<String> = fs::read_dir(dir)
        .map_err(|e| format!("Failed to read {}: {e}", dir.display()))?
        .filter_map(|e| e.ok().and_then(|x| x.file_name().into_string().ok()))
        .collect();
    names.sort();

    for name in names {
        let full = dir.join(&name);
        let rel = if rel_prefix.is_empty() {
            name.clone()
        } else {
            format!("{rel_prefix}/{name}")
        };
        let meta = fs::symlink_metadata(&full)
            .map_err(|e| format!("stat failed for {}: {e}", full.display()))?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            let child = build_tree(
                &full,
                &rel,
                unpacked_entries,
                offset_cursor,
                payload,
                unpacked_root,
            )?;
            files_map.insert(name, child);
        } else if meta.is_file() {
            let data =
                fs::read(&full).map_err(|e| format!("read failed for {}: {e}", full.display()))?;
            let size = data.len() as u64;
            if unpacked_entries.contains(&rel) {
                let dst = unpacked_root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                if let Some(parent) = dst.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                fs::write(&dst, &data).map_err(|e| e.to_string())?;
                files_map.insert(name, json!({ "size": size, "unpacked": true }));
            } else {
                let off = *offset_cursor;
                *offset_cursor += size;
                payload.extend_from_slice(&data);
                files_map.insert(name, json!({ "size": size, "offset": off.to_string() }));
            }
        }
    }
    Ok(json!({ "files": Value::Object(files_map) }))
}

/// Packs `src_dir` into an Electron `.asar` archive preserving any relative paths listed in `unpacked_entries`.
pub fn pack_preserving_unpacked(
    src_dir: &Path,
    out_asar: &Path,
    unpacked_entries: &BTreeSet<String>,
) -> Result<(), String> {
    let mut offset_cursor = 0u64;
    let mut payload = Vec::new();
    let unpacked_root = PathBuf::from(format!("{}.unpacked", out_asar.display()));
    let header = build_tree(
        src_dir,
        "",
        unpacked_entries,
        &mut offset_cursor,
        &mut payload,
        &unpacked_root,
    )?;
    let header_json = serde_json::to_vec(&header).map_err(|e| e.to_string())?;
    let json_len = header_json.len();
    let pad = (4 - (json_len % 4)) % 4;
    let header_pickle_payload = 4 + json_len + pad;
    let header_pickle_size = 4 + header_pickle_payload;

    if let Some(parent) = out_asar.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = out_asar.with_extension("asar.tmp");
    let mut file = File::create(&tmp).map_err(|e| e.to_string())?;
    file.write_all(&4u32.to_le_bytes())
        .map_err(|e| e.to_string())?;
    file.write_all(&(header_pickle_size as u32).to_le_bytes())
        .map_err(|e| e.to_string())?;
    file.write_all(&(header_pickle_payload as u32).to_le_bytes())
        .map_err(|e| e.to_string())?;
    file.write_all(&(json_len as u32).to_le_bytes())
        .map_err(|e| e.to_string())?;
    file.write_all(&header_json).map_err(|e| e.to_string())?;
    if pad > 0 {
        file.write_all(&vec![0u8; pad]).map_err(|e| e.to_string())?;
    }
    file.write_all(&payload).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    fs::rename(&tmp, out_asar).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_packed_and_unpacked_entries_and_blocks_traversal() {
        let base = std::env::temp_dir().join(format!("asar-rs-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let src = base.join("src");
        fs::create_dir_all(src.join("dist")).unwrap();
        fs::write(src.join("package.json"), r#"{"version":"2.42.0"}"#).unwrap();
        fs::write(src.join("dist/main.js"), "console.log('hi');").unwrap();
        fs::write(src.join("dist/native.bin"), [1u8, 2, 3, 4]).unwrap();

        let out_asar = base.join("app.asar");
        let mut unpacked = BTreeSet::new();
        unpacked.insert("dist/native.bin".to_string());
        pack_preserving_unpacked(&src, &out_asar, &unpacked).unwrap();

        let entries = list_entries(&out_asar).unwrap();
        assert_eq!(entries.len(), 3);
        assert!(
            entries
                .iter()
                .any(|e| e.path == "dist/native.bin" && e.unpacked)
        );
        assert_eq!(
            String::from_utf8(read_file_bytes(&out_asar, "package.json").unwrap()).unwrap(),
            r#"{"version":"2.42.0"}"#
        );
        assert_eq!(
            read_file_bytes(&out_asar, "dist/native.bin").unwrap(),
            vec![1u8, 2, 3, 4]
        );
        assert!(read_file_bytes(&out_asar, "../secret").is_err());
        assert_eq!(sha256_file(&out_asar).unwrap().len(), 64);

        let _ = fs::remove_dir_all(&base);
    }
}
