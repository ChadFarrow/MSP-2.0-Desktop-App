// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use argon2::{Argon2, password_hash::SaltString};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    XChaCha20Poly1305, XNonce,
};
use directories::ProjectDirs;
use nostr_sdk::prelude::*;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write as _;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::State;
use uuid::Uuid;
use zeroize::Zeroize;

/// Default Nostr relays for publishing and fetching events
const DEFAULT_RELAYS: &[&str] = &[
    "wss://relay.damus.io",
    "wss://relay.primal.net",
    "wss://nos.lol",
    "wss://relay.nostr.band",
];

/// The app's own HTTP requests (Blossom) send `<AppName>/<version> (+<link>)`:
/// the product name without its space, the version that the release workflow
/// writes into tauri.conf.json, and the public repo page, where the app is
/// downloaded. No email, no browser imitation. reqwest sends no User-Agent by
/// default, so every client comes from `http_client()`.
const APP_NAME: &str = "MSPStudio";
const APP_URL: &str = "https://github.com/ChadFarrow/MSP-2.0-Desktop-App";

fn user_agent_for(version: &str) -> String {
    format!("{}/{} (+{})", APP_NAME, version, APP_URL)
}

fn http_client_for(version: &str) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(user_agent_for(version))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))
}

fn http_client(app: &tauri::AppHandle) -> Result<reqwest::Client, String> {
    http_client_for(&app.package_info().version.to_string())
}

// Store for the Nostr client and keys
struct NostrState {
    keys: Mutex<Option<Keys>>,
    client: Mutex<Option<Client>>,
}

#[derive(Serialize, Deserialize)]
struct NostrProfile {
    pubkey: String,
    npub: String,
}

#[derive(Serialize, Deserialize)]
struct SignedEvent {
    id: String,
    pubkey: String,
    created_at: u64,
    kind: u16,
    tags: Vec<Vec<String>>,
    content: String,
    sig: String,
}

// Local feed storage types
#[derive(Serialize, Deserialize, Clone)]
struct LocalFeed {
    id: String,
    title: String,
    feed_type: String, // "album", "video", or "publisher"
    xml: String,
    created_at: u64,
    updated_at: u64,
    /// The feed's <podcast:guid>. The frontend sends it back with the id on the next save.
    #[serde(default)]
    guid: Option<String>,
    /// Name of the feed's .xml file. None for a legacy .json feed, whose name is an internal id.
    #[serde(default)]
    file_name: Option<String>,
}

/// The local file that an open feed was loaded from or last saved to.
#[derive(Deserialize)]
struct LocalFeedRef {
    id: String,
    guid: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct FeedSummary {
    id: String,
    title: String,
    feed_type: String,
    created_at: u64,
    updated_at: u64,
}

// Encrypted key storage types (v2 - multiple keys)
#[derive(Serialize, Deserialize, Clone)]
struct StoredKeyEntry {
    pubkey: String,
    mode: String, // "password" or "device"
    nonce: String,
    ciphertext: String,
    argon2_salt: String,
    created_at: u64,
    label: Option<String>, // Optional user-defined label
}

#[derive(Serialize, Deserialize, Clone)]
struct KeystoreFile {
    version: u32,
    keys: Vec<StoredKeyEntry>,
}

// Legacy v1 format for migration
#[derive(Serialize, Deserialize)]
struct StoredKeyFileV1 {
    version: u32,
    mode: String,
    nonce: String,
    ciphertext: String,
    argon2_salt: String,
    pubkey: String,
    created_at: u64,
}

#[derive(Serialize, Deserialize, Clone)]
struct StoredKeyInfo {
    pubkey: String,
    mode: String,
    created_at: u64,
    label: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct StoredKeysResponse {
    keys: Vec<StoredKeyInfo>,
}

// Constants for Argon2
const ARGON2_MEMORY_KB: u32 = 65536; // 64MB
const ARGON2_ITERATIONS: u32 = 3;
const ARGON2_PARALLELISM: u32 = 1;

// App-specific salt for device mode
const DEVICE_MODE_APP_SALT: &[u8] = b"msp-studio-device-key-v1";

/// Get the current Unix timestamp in seconds
fn get_current_timestamp() -> Result<u64, String> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())
        .map(|d| d.as_secs())
}

/// Normalize a server URL by removing trailing slashes
fn normalize_server_url(url: &str) -> &str {
    url.trim_end_matches('/')
}

/// Convert a nostr_sdk Event to our SignedEvent struct
fn event_to_signed_event(event: &Event) -> SignedEvent {
    SignedEvent {
        id: event.id.to_hex(),
        pubkey: event.pubkey.to_hex(),
        created_at: event.created_at.as_u64(),
        kind: event.kind.as_u16(),
        tags: event.tags.iter().map(|t| t.as_slice().to_vec()).collect(),
        content: event.content.to_string(),
        sig: event.sig.to_string(),
    }
}

/// Login helper that sets up the client with keys and connects to relays
async fn login_with_keys(keys: Keys, state: &NostrState) -> Result<NostrProfile, String> {
    let pubkey = keys.public_key().to_hex();
    let npub = keys.public_key().to_bech32().map_err(|e| e.to_string())?;

    let client = Client::new(keys.clone());

    for relay in DEFAULT_RELAYS {
        let _ = client.add_relay(*relay).await;
    }

    client.connect().await;

    *state.keys.lock().unwrap() = Some(keys);
    *state.client.lock().unwrap() = Some(client);

    Ok(NostrProfile { pubkey, npub })
}

/// Get the app data directory
fn get_data_dir() -> Result<PathBuf, String> {
    let proj_dirs = ProjectDirs::from("com", "podtards", "msp-studio")
        .ok_or("Could not determine app data directory")?;
    
    let data_dir = proj_dirs.data_dir().to_path_buf();
    
    // Create feeds subdirectory
    let feeds_dir = data_dir.join("feeds");
    fs::create_dir_all(&feeds_dir).map_err(|e| e.to_string())?;
    
    Ok(feeds_dir)
}

/// Extract the text of the first <tag> inside <channel> of RSS XML
fn extract_channel_text(xml: &str, tag: &str) -> Option<String> {
    // Skip the xml declaration and the rss tag
    let xml = &xml[xml.find("<channel")?..];
    let open = format!("<{}>", tag);
    let xml = &xml[xml.find(&open)? + open.len()..];
    let text = xml[..xml.find(&format!("</{}>", tag))?].trim();
    // Strip CDATA if present
    let text = text.strip_prefix("<![CDATA[").unwrap_or(text);
    let text = text.strip_suffix("]]>").unwrap_or(text);
    let text = text.trim();
    if text.is_empty() { None } else { Some(text.to_string()) }
}

fn extract_xml_title(xml: &str) -> Option<String> {
    extract_channel_text(xml, "title")
}

fn extract_xml_guid(xml: &str) -> Option<String> {
    extract_channel_text(xml, "podcast:guid")
}

/// Detect feed type from RSS XML content
fn detect_feed_type(xml: &str) -> String {
    // Check <podcast:medium> element content (authoritative), not medium= attributes
    // which may appear on <podcast:remoteItem> elements
    if xml.contains("<podcast:medium>publisher</podcast:medium>") {
        "publisher".to_string()
    } else if xml.contains("<podcast:medium>video</podcast:medium>") {
        "video".to_string()
    } else {
        "album".to_string()
    }
}

/// Longest stem made from a title, in bytes. File systems allow 255 bytes for the
/// whole name, which also takes a number and ".xml".
const MAX_TITLE_STEM_BYTES: usize = 200;

/// A title as the stem of a new file name: lower case, words joined by '_'.
/// Letters that are not Latin stay, so the folder remains readable.
fn title_stem(title: &str) -> String {
    let mut stem = String::new();
    for c in title.chars() {
        if c.is_alphanumeric() || c == '-' {
            stem.extend(c.to_lowercase());
        } else if !stem.is_empty() && !stem.ends_with('_') {
            stem.push('_');
        }
    }
    let mut end = stem.len().min(MAX_TITLE_STEM_BYTES);
    while !stem.is_char_boundary(end) {
        end -= 1;
    }
    stem.truncate(end);
    let stem = stem.trim_end_matches('_');
    if stem.is_empty() {
        "untitled".to_string()
    } else if is_windows_device(stem) {
        format!("{}_feed", stem)
    } else {
        stem.to_string()
    }
}

/// Windows opens a device, not a file, for these names, with any extension.
fn is_windows_device(stem: &str) -> bool {
    let name = stem.split('.').next().unwrap_or_default().trim_end().to_ascii_lowercase();
    match name.as_str() {
        "con" | "prn" | "aux" | "nul" => true,
        _ => name
            .strip_prefix("com")
            .or_else(|| name.strip_prefix("lpt"))
            .is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9'])),
    }
}

/// A stem from outside (an imported file, a stored draft) that is a plain file name
/// on every system, else None: no path, no reserved character, no hidden file.
fn portable_stem(stem: &str) -> Option<&str> {
    let usable = !stem.is_empty()
        && stem.len() <= 250
        && !stem.starts_with('.')
        && !stem.chars().any(|c| c.is_control() || r#"/\:*?"<>|"#.contains(c))
        && !is_windows_device(stem);
    usable.then_some(stem)
}

/// The stem for an imported feed's own file. The app reads only `<stem>.xml`, so an
/// extension that says the same (`Feed.XML`, `feed.rss`) is replaced by it.
fn imported_stem(file_name: &str) -> Option<&str> {
    let stem = match file_name.rsplit_once('.') {
        Some((stem, ext)) if ["xml", "rss"].contains(&ext.to_ascii_lowercase().as_str()) => stem,
        _ => file_name,
    };
    portable_stem(stem)
}

/// An id from the frontend names a file in the feeds folder, so it is one name there,
/// never a path out of it. Wider than portable_stem(): the user can put any file there.
fn check_id(id: &str) -> Result<(), String> {
    let mut parts = Path::new(id).components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(name)), None) if name == id => Ok(()),
        _ => Err(format!("Feed not found: {}", id)),
    }
}

fn xml_name(stem: &str) -> String {
    format!("{}.xml", stem)
}

/// The names in the feeds folder, spelled as they are on disk.
fn names_in(feeds_dir: &Path) -> Result<Vec<String>, String> {
    let entries = fs::read_dir(feeds_dir).map_err(|e| e.to_string())?;
    entries
        .map(|entry| Ok(entry.map_err(|e| e.to_string())?.file_name().to_string_lossy().to_string()))
        .collect()
}

/// True when no file has this name on any system. macOS and Windows see
/// `My_Album.xml` and `my_album.xml` as one file, so the listing decides about case
/// and the disk about the rest (macOS: an accent as its own character or not).
fn is_free(feeds_dir: &Path, names: &[String], stem: &str) -> bool {
    let name = xml_name(stem);
    let folded = name.to_lowercase();
    !names.iter().any(|n| n.to_lowercase() == folded)
        && fs::symlink_metadata(feeds_dir.join(name)).is_err()
}

/// True when `current` still names the file of the feed that is open. Exact case, and
/// the same <podcast:guid> as when the app last read or wrote it: the user can delete
/// that file and put another feed there under the same name.
fn is_current_file(feeds_dir: &Path, names: &[String], current: &LocalFeedRef) -> bool {
    let name = xml_name(&current.id);
    names.contains(&name)
        && fs::read_to_string(feeds_dir.join(name))
            .is_ok_and(|xml| extract_xml_guid(&xml) == current.guid)
}

/// The stem for a feed that has no file yet: the first free one of its earlier name
/// (its file is gone), the name it was imported under, and its title with a number.
fn new_stem(
    feeds_dir: &Path,
    names: &[String],
    earlier: Option<&str>,
    file_name: Option<&str>,
    title: &str,
) -> String {
    let own = [earlier.and_then(portable_stem), file_name.and_then(imported_stem)];
    let from_title = title_stem(title);
    own.into_iter()
        .flatten()
        .map(str::to_string)
        .chain(std::iter::once(from_title.clone()))
        .chain((2..1000).map(|n| format!("{}_{}", from_title, n)))
        .find(|stem| is_free(feeds_dir, names, stem))
        .unwrap_or_else(|| Uuid::new_v4().to_string())
}

/// Replace a file in one step. The text goes to a temp file in the same folder first,
/// so a write that fails (a full disk) leaves the old file as it was.
fn write_whole_file(path: &Path, text: &str) -> Result<(), String> {
    let temp = path.with_file_name(format!(".{}.tmp", Uuid::new_v4()));
    let written = fs::File::create(&temp)
        .and_then(|mut file| {
            file.write_all(text.as_bytes())?;
            file.sync_all()
        })
        .and_then(|()| fs::rename(&temp, path));
    if written.is_err() {
        let _ = fs::remove_file(&temp);
    }
    written.map_err(|e| e.to_string())
}

/// Get file modification time as unix timestamp
fn file_mtime(path: &std::path::Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Save a feed locally as a plain XML file. `current` is the file that the open feed
/// already has, `file_name` the name that it was imported under.
#[tauri::command]
fn save_feed_local(
    current: Option<LocalFeedRef>,
    file_name: Option<String>,
    title: String,
    feed_type: String,
    xml: String,
) -> Result<LocalFeed, String> {
    save_feed_in(&get_data_dir()?, current, file_name, title, feed_type, xml)
}

fn save_feed_in(
    feeds_dir: &Path,
    current: Option<LocalFeedRef>,
    file_name: Option<String>,
    title: String,
    feed_type: String,
    xml: String,
) -> Result<LocalFeed, String> {
    let names = names_in(feeds_dir)?;
    // A feed of the old .json format gets an .xml file now, and a name that says what it is.
    let legacy_id = current
        .as_ref()
        .and_then(|c| portable_stem(&c.id))
        .filter(|id| names.contains(&format!("{}.json", id)));

    let stem = match &current {
        Some(c) if is_current_file(feeds_dir, &names, c) => c.id.clone(),
        _ => {
            let earlier = current.as_ref().map(|c| c.id.as_str()).filter(|_| legacy_id.is_none());
            new_stem(feeds_dir, &names, earlier, file_name.as_deref(), &title)
        }
    };
    let xml_path = feeds_dir.join(xml_name(&stem));
    write_whole_file(&xml_path, &xml)?;

    // Only now that the feed is safely on disk: what the old format left behind.
    if let Some(id) = legacy_id {
        let _ = fs::remove_file(feeds_dir.join(format!("{}.json", id)));
        let _ = fs::remove_file(feeds_dir.join(format!("{}.meta.json", id)));
    }

    let mtime = file_mtime(&xml_path);

    Ok(LocalFeed {
        file_name: Some(xml_name(&stem)),
        id: stem,
        title,
        feed_type,
        guid: extract_xml_guid(&xml),
        xml,
        created_at: mtime,
        updated_at: mtime,
    })
}

/// Load a feed by slug (filename stem)
#[tauri::command]
fn load_feed_local(id: String) -> Result<LocalFeed, String> {
    load_feed_in(&get_data_dir()?, id)
}

fn load_feed_in(feeds_dir: &Path, id: String) -> Result<LocalFeed, String> {
    check_id(&id)?;

    // Try .xml file
    let xml_path = feeds_dir.join(xml_name(&id));
    if xml_path.exists() {
        let xml = fs::read_to_string(&xml_path).map_err(|e| e.to_string())?;
        let title = extract_xml_title(&xml).unwrap_or_else(|| id.clone());
        let feed_type = detect_feed_type(&xml);
        let mtime = file_mtime(&xml_path);
        return Ok(LocalFeed {
            file_name: Some(xml_name(&id)),
            id,
            title,
            feed_type,
            guid: extract_xml_guid(&xml),
            xml,
            created_at: mtime,
            updated_at: mtime,
        });
    }

    // Legacy .json fallback
    let legacy_path = feeds_dir.join(format!("{}.json", id));
    if legacy_path.exists() {
        let content = fs::read_to_string(&legacy_path).map_err(|e| e.to_string())?;
        let feed: LocalFeed = serde_json::from_str(&content).map_err(|e| e.to_string())?;
        // The file's own name, not the id in its text, which can say anything.
        return Ok(LocalFeed { id, ..feed });
    }

    Err(format!("Feed not found: {}", id))
}

/// List all local feeds (scans .xml files in feeds directory)
#[tauri::command]
fn list_feeds_local() -> Result<Vec<FeedSummary>, String> {
    list_feeds_in(&get_data_dir()?)
}

fn list_feeds_in(feeds_dir: &Path) -> Result<Vec<FeedSummary>, String> {
    let mut feeds = Vec::new();
    let mut seen_slugs = std::collections::HashSet::new();

    // Scan .xml files
    let entries = fs::read_dir(feeds_dir).map_err(|e| e.to_string())?;
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let filename = path.file_name().unwrap_or_default().to_string_lossy().to_string();

        if let Some(slug) = filename.strip_suffix(".xml").map(str::to_string) {
            if let Ok(xml) = fs::read_to_string(&path) {
                let title = extract_xml_title(&xml).unwrap_or_else(|| slug.clone());
                let feed_type = detect_feed_type(&xml);
                let mtime = file_mtime(&path);
                seen_slugs.insert(slug.clone());
                feeds.push(FeedSummary {
                    id: slug,
                    title,
                    feed_type,
                    created_at: mtime,
                    updated_at: mtime,
                });
            }
        }
    }

    // Legacy fallback: .json files
    let entries = fs::read_dir(feeds_dir).map_err(|e| e.to_string())?;
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let filename = path.file_name().unwrap_or_default().to_string_lossy().to_string();

        let Some(id) = filename.strip_suffix(".json").map(str::to_string) else { continue };
        if !id.ends_with(".meta") {
            if let Ok(content) = fs::read_to_string(&path) {
                if let Ok(feed) = serde_json::from_str::<LocalFeed>(&content) {
                    if !seen_slugs.contains(&id) {
                        feeds.push(FeedSummary {
                            id,
                            title: feed.title,
                            feed_type: feed.feed_type,
                            created_at: feed.created_at,
                            updated_at: feed.updated_at,
                        });
                    }
                }
            }
        }
    }

    feeds.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(feeds)
}

/// Delete a feed by slug
#[tauri::command]
fn delete_feed_local(id: String) -> Result<(), String> {
    delete_feed_in(&get_data_dir()?, id)
}

fn delete_feed_in(feeds_dir: &Path, id: String) -> Result<(), String> {
    check_id(&id)?;
    let xml_path = feeds_dir.join(format!("{}.xml", id));
    let legacy_path = feeds_dir.join(format!("{}.json", id));
    let meta_path = feeds_dir.join(format!("{}.meta.json", id));

    let mut found = false;
    for path in [&xml_path, &legacy_path, &meta_path] {
        if path.exists() {
            fs::remove_file(path).map_err(|e| e.to_string())?;
            found = true;
        }
    }

    if !found {
        return Err(format!("Feed not found: {}", id));
    }
    Ok(())
}

/// Export feed XML to a file (using native save dialog)
#[tauri::command]
fn get_feeds_directory() -> Result<String, String> {
    let feeds_dir = get_data_dir()?;
    Ok(feeds_dir.to_string_lossy().to_string())
}

// Blossom server types
#[derive(Serialize, Deserialize)]
struct BlossomUploadResult {
    url: String,
    sha256: String,
    size: usize,
}

/// Create a Blossom auth event (kind 24242)
fn create_blossom_auth(
    keys: &Keys,
    sha256: &str,
    action: &str,
    expiration_secs: u64,
) -> Result<Event, String> {
    let expiration = get_current_timestamp()? + expiration_secs;

    let event = EventBuilder::new(Kind::from(24242), "")
        .tag(Tag::parse(["t", action]).map_err(|e| e.to_string())?)
        .tag(Tag::parse(["x", sha256]).map_err(|e| e.to_string())?)
        .tag(Tag::parse(["expiration", &expiration.to_string()]).map_err(|e| e.to_string())?)
        .sign_with_keys(keys)
        .map_err(|e| e.to_string())?;

    Ok(event)
}

/// Shared implementation for Blossom uploads
async fn perform_blossom_upload(
    app: &tauri::AppHandle,
    content_bytes: Vec<u8>,
    keys: &Keys,
    server_url: &str,
    mime_type: &str,
) -> Result<BlossomUploadResult, String> {
    let size = content_bytes.len();

    // Calculate SHA256
    let mut hasher = Sha256::new();
    hasher.update(&content_bytes);
    let sha256 = hex::encode(hasher.finalize());

    // Create auth event (valid for 5 minutes)
    let auth_event = create_blossom_auth(keys, &sha256, "upload", 300)?;
    let auth_json = serde_json::to_string(&auth_event).map_err(|e| e.to_string())?;
    let auth_base64 = BASE64.encode(&auth_json);

    // Upload to Blossom server
    let client = http_client(app)?;
    let base_url = normalize_server_url(server_url);
    let upload_url = format!("{}/upload", base_url);

    let response = client
        .put(&upload_url)
        .header("Authorization", format!("Nostr {}", auth_base64))
        .header("Content-Type", mime_type)
        .body(content_bytes)
        .send()
        .await
        .map_err(|e| format!("Upload failed: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("Blossom server error {}: {}", status, error_text));
    }

    let blob_url = format!("{}/{}", base_url, sha256);

    Ok(BlossomUploadResult {
        url: blob_url,
        sha256,
        size,
    })
}

/// Upload content to a Blossom server
#[tauri::command]
async fn blossom_upload(
    app: tauri::AppHandle,
    server_url: String,
    content: String,
    content_type: Option<String>,
    state: State<'_, NostrState>,
) -> Result<BlossomUploadResult, String> {
    let keys = state
        .keys
        .lock()
        .unwrap()
        .clone()
        .ok_or("Not logged in - Nostr key required for Blossom upload")?;

    let mime_type = content_type.unwrap_or_else(|| "application/xml".to_string());

    perform_blossom_upload(&app, content.into_bytes(), &keys, &server_url, &mime_type).await
}

/// Upload a file from disk to Blossom
#[tauri::command]
async fn blossom_upload_file(
    app: tauri::AppHandle,
    server_url: String,
    file_path: String,
    state: State<'_, NostrState>,
) -> Result<BlossomUploadResult, String> {
    let keys = state
        .keys
        .lock()
        .unwrap()
        .clone()
        .ok_or("Not logged in - Nostr key required for Blossom upload")?;

    // Read file
    let content_bytes = fs::read(&file_path).map_err(|e| format!("Failed to read file: {}", e))?;

    // Guess content type from extension
    let mime_type = match file_path.rsplit('.').next() {
        Some("xml") => "application/xml",
        Some("json") => "application/json",
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("wav") => "audio/wav",
        Some("ogg") => "audio/ogg",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        _ => "application/octet-stream",
    };

    perform_blossom_upload(&app, content_bytes, &keys, &server_url, mime_type).await
}

/// Delete a blob from a Blossom server
#[tauri::command]
async fn blossom_delete(
    app: tauri::AppHandle,
    server_url: String,
    sha256: String,
    state: State<'_, NostrState>,
) -> Result<(), String> {
    let keys = state
        .keys
        .lock()
        .unwrap()
        .clone()
        .ok_or("Not logged in")?;

    let auth_event = create_blossom_auth(&keys, &sha256, "delete", 300)?;
    let auth_json = serde_json::to_string(&auth_event).map_err(|e| e.to_string())?;
    let auth_base64 = BASE64.encode(&auth_json);

    let client = http_client(&app)?;
    let delete_url = format!("{}/{}", normalize_server_url(&server_url), sha256);

    let response = client
        .delete(&delete_url)
        .header("Authorization", format!("Nostr {}", auth_base64))
        .send()
        .await
        .map_err(|e| format!("Delete failed: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("Blossom server error {}: {}", status, error_text));
    }

    Ok(())
}

/// List blobs on a Blossom server for the logged-in user
#[tauri::command]
async fn blossom_list(
    app: tauri::AppHandle,
    server_url: String,
    state: State<'_, NostrState>,
) -> Result<Vec<serde_json::Value>, String> {
    let keys = state
        .keys
        .lock()
        .unwrap()
        .clone()
        .ok_or("Not logged in")?;

    let pubkey = keys.public_key().to_hex();

    let client = http_client(&app)?;
    let list_url = format!("{}/list/{}", normalize_server_url(&server_url), pubkey);

    let response = client
        .get(&list_url)
        .send()
        .await
        .map_err(|e| format!("List failed: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_default();
        return Err(format!("Blossom server error {}: {}", status, error_text));
    }

    let blobs: Vec<serde_json::Value> = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse response: {}", e))?;

    Ok(blobs)
}

/// Login with nsec (private key)
#[tauri::command]
async fn nostr_login_nsec(
    nsec: String,
    state: State<'_, NostrState>,
) -> Result<NostrProfile, String> {
    let secret_key = SecretKey::from_bech32(&nsec).map_err(|e| e.to_string())?;
    let keys = Keys::new(secret_key);
    login_with_keys(keys, &state).await
}

/// Login with hex private key
#[tauri::command]
async fn nostr_login_hex(
    hex_key: String,
    state: State<'_, NostrState>,
) -> Result<NostrProfile, String> {
    let secret_key = SecretKey::from_hex(&hex_key).map_err(|e| e.to_string())?;
    let keys = Keys::new(secret_key);
    login_with_keys(keys, &state).await
}

/// Logout - clear keys and disconnect
#[tauri::command]
async fn nostr_logout(state: State<'_, NostrState>) -> Result<(), String> {
    let client = state.client.lock().unwrap().take();
    if let Some(c) = client {
        let _ = c.disconnect().await;
    }
    *state.keys.lock().unwrap() = None;
    Ok(())
}

/// Get current login status
#[tauri::command]
fn nostr_get_pubkey(state: State<'_, NostrState>) -> Option<NostrProfile> {
    state.keys.lock().unwrap().as_ref().map(|keys| {
        NostrProfile {
            pubkey: keys.public_key().to_hex(),
            npub: keys.public_key().to_bech32().unwrap_or_default(),
        }
    })
}

/// Sign an event
#[tauri::command]
async fn nostr_sign_event(
    kind: u16,
    content: String,
    tags: Vec<Vec<String>>,
    state: State<'_, NostrState>,
) -> Result<SignedEvent, String> {
    let keys = state
        .keys
        .lock()
        .unwrap()
        .clone()
        .ok_or("Not logged in")?;
    
    let kind = Kind::from(kind);
    
    let mut builder = EventBuilder::new(kind, &content);
    
    for tag in &tags {
        if !tag.is_empty() {
            let tag = Tag::parse(tag).map_err(|e| e.to_string())?;
            builder = builder.tag(tag);
        }
    }
    
    let event = builder.sign_with_keys(&keys).map_err(|e| e.to_string())?;

    Ok(event_to_signed_event(&event))
}

/// Publish an event to relays
#[tauri::command]
async fn nostr_publish_event(
    kind: u16,
    content: String,
    tags: Vec<Vec<String>>,
    state: State<'_, NostrState>,
) -> Result<String, String> {
    let keys = state
        .keys
        .lock()
        .unwrap()
        .clone()
        .ok_or("Not logged in")?;
    
    let client = state
        .client
        .lock()
        .unwrap()
        .clone()
        .ok_or("Client not initialized")?;
    
    let kind = Kind::from(kind);
    
    let mut builder = EventBuilder::new(kind, &content);
    
    for tag in &tags {
        if !tag.is_empty() {
            let tag = Tag::parse(tag).map_err(|e| e.to_string())?;
            builder = builder.tag(tag);
        }
    }
    
    let event = builder.sign_with_keys(&keys).map_err(|e| e.to_string())?;
    let event_id = event.id.to_hex();
    
    client
        .send_event(event)
        .await
        .map_err(|e| e.to_string())?;
    
    Ok(event_id)
}

/// Fetch events from relays
#[tauri::command]
async fn nostr_fetch_events(
    kinds: Vec<u16>,
    authors: Option<Vec<String>>,
    limit: Option<usize>,
    state: State<'_, NostrState>,
) -> Result<Vec<SignedEvent>, String> {
    let client = state
        .client
        .lock()
        .unwrap()
        .clone()
        .ok_or("Client not initialized")?;
    
    let kinds: Vec<Kind> = kinds.into_iter().map(Kind::from).collect();
    
    let mut filter = Filter::new().kinds(kinds);
    
    if let Some(authors) = authors {
        let pubkeys: Result<Vec<PublicKey>, _> = authors
            .iter()
            .map(|a| PublicKey::from_hex(a))
            .collect();
        filter = filter.authors(pubkeys.map_err(|e| e.to_string())?);
    }
    
    if let Some(limit) = limit {
        filter = filter.limit(limit);
    }
    
    let events = client
        .fetch_events(vec![filter], None)
        .await
        .map_err(|e| e.to_string())?;

    Ok(events.iter().map(event_to_signed_event).collect())
}

// ============================================================================
// Encrypted Key Storage
// ============================================================================

/// Get the keystore file path
fn get_keystore_path() -> Result<PathBuf, String> {
    let proj_dirs = ProjectDirs::from("com", "podtards", "msp-studio")
        .ok_or("Could not determine app data directory")?;

    let data_dir = proj_dirs.data_dir();
    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;

    Ok(data_dir.join("keystore.json"))
}

/// Derive encryption key from password using Argon2id
fn derive_key_from_password(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let argon2 = Argon2::new(
        argon2::Algorithm::Argon2id,
        argon2::Version::V0x13,
        argon2::Params::new(ARGON2_MEMORY_KB, ARGON2_ITERATIONS, ARGON2_PARALLELISM, Some(32))
            .map_err(|e| e.to_string())?,
    );

    let mut key = [0u8; 32];
    argon2
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Key derivation failed: {}", e))?;

    Ok(key)
}

/// Derive encryption key from device ID (for passwordless mode)
fn derive_key_from_device() -> Result<[u8; 32], String> {
    let machine_id = machine_uid::get().map_err(|e| format!("Failed to get machine ID: {}", e))?;

    // Combine machine ID with app salt
    let mut combined = Vec::new();
    combined.extend_from_slice(machine_id.as_bytes());
    combined.extend_from_slice(DEVICE_MODE_APP_SALT);

    // Use SHA256 as salt for Argon2
    let mut hasher = Sha256::new();
    hasher.update(&combined);
    let salt = hasher.finalize();

    derive_key_from_password(&machine_id, &salt[..16])
}

/// Encrypt nsec with the given key
fn encrypt_nsec(nsec: &str, key: &[u8; 32]) -> Result<(String, String), String> {
    let cipher = XChaCha20Poly1305::new_from_slice(key)
        .map_err(|e| format!("Failed to create cipher: {}", e))?;

    // Generate random nonce
    let mut nonce_bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let nonce = XNonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, nsec.as_bytes())
        .map_err(|e| format!("Encryption failed: {}", e))?;

    Ok((
        BASE64.encode(nonce_bytes),
        BASE64.encode(ciphertext),
    ))
}

/// Decrypt nsec with the given key
fn decrypt_nsec(nonce_b64: &str, ciphertext_b64: &str, key: &[u8; 32]) -> Result<String, String> {
    let cipher = XChaCha20Poly1305::new_from_slice(key)
        .map_err(|e| format!("Failed to create cipher: {}", e))?;

    let nonce_bytes = BASE64
        .decode(nonce_b64)
        .map_err(|e| format!("Invalid nonce: {}", e))?;

    if nonce_bytes.len() != 24 {
        return Err("Invalid nonce length".to_string());
    }

    let nonce = XNonce::from_slice(&nonce_bytes);

    let ciphertext = BASE64
        .decode(ciphertext_b64)
        .map_err(|e| format!("Invalid ciphertext: {}", e))?;

    let plaintext = cipher
        .decrypt(nonce, ciphertext.as_slice())
        .map_err(|_| "Decryption failed - incorrect password or corrupted data".to_string())?;

    String::from_utf8(plaintext).map_err(|e| format!("Invalid UTF-8: {}", e))
}

/// Set restrictive file permissions on Unix
#[cfg(unix)]
fn set_file_permissions(path: &PathBuf) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let permissions = std::fs::Permissions::from_mode(0o600);
    fs::set_permissions(path, permissions).map_err(|e| e.to_string())
}

#[cfg(not(unix))]
fn set_file_permissions(_path: &PathBuf) -> Result<(), String> {
    // Windows doesn't use Unix-style permissions
    Ok(())
}

/// Load keystore, migrating from v1 if necessary
fn load_keystore() -> Result<KeystoreFile, String> {
    let keystore_path = get_keystore_path()?;

    if !keystore_path.exists() {
        return Ok(KeystoreFile {
            version: 2,
            keys: Vec::new(),
        });
    }

    let content = fs::read_to_string(&keystore_path).map_err(|e| e.to_string())?;

    // Try to parse as v2 first
    if let Ok(keystore) = serde_json::from_str::<KeystoreFile>(&content) {
        if keystore.version == 2 {
            return Ok(keystore);
        }
    }

    // Try to parse as v1 and migrate
    if let Ok(v1) = serde_json::from_str::<StoredKeyFileV1>(&content) {
        let entry = StoredKeyEntry {
            pubkey: v1.pubkey,
            mode: v1.mode,
            nonce: v1.nonce,
            ciphertext: v1.ciphertext,
            argon2_salt: v1.argon2_salt,
            created_at: v1.created_at,
            label: None,
        };

        let keystore = KeystoreFile {
            version: 2,
            keys: vec![entry],
        };

        // Save migrated keystore
        save_keystore(&keystore)?;

        return Ok(keystore);
    }

    Err("Failed to parse keystore file".to_string())
}

/// Save keystore to disk
fn save_keystore(keystore: &KeystoreFile) -> Result<(), String> {
    let keystore_path = get_keystore_path()?;
    let json = serde_json::to_string_pretty(keystore).map_err(|e| e.to_string())?;
    fs::write(&keystore_path, json).map_err(|e| e.to_string())?;
    set_file_permissions(&keystore_path)?;
    Ok(())
}

/// List all stored keys
#[tauri::command]
fn list_stored_keys() -> Result<StoredKeysResponse, String> {
    let keystore = load_keystore()?;

    let keys: Vec<StoredKeyInfo> = keystore
        .keys
        .iter()
        .map(|k| StoredKeyInfo {
            pubkey: k.pubkey.clone(),
            mode: k.mode.clone(),
            created_at: k.created_at,
            label: k.label.clone(),
        })
        .collect();

    Ok(StoredKeysResponse { keys })
}

/// Check if a stored key exists (for backwards compatibility)
#[tauri::command]
fn check_stored_key() -> Result<StoredKeysResponse, String> {
    list_stored_keys()
}

/// Store key with password protection
#[tauri::command]
fn store_key_with_password(nsec: String, password: String, label: Option<String>) -> Result<(), String> {
    if password.is_empty() {
        return Err("Password cannot be empty".to_string());
    }

    // Validate nsec and get pubkey
    let secret_key = SecretKey::from_bech32(&nsec).map_err(|e| e.to_string())?;
    let keys = Keys::new(secret_key);
    let pubkey = keys.public_key().to_hex();

    // Load existing keystore
    let mut keystore = load_keystore()?;

    // Remove existing entry for this pubkey if present
    keystore.keys.retain(|k| k.pubkey != pubkey);

    // Generate salt
    let salt = SaltString::generate(&mut rand::thread_rng());
    let salt_str = salt.as_str();

    // Derive key and encrypt
    let mut encryption_key = derive_key_from_password(&password, salt_str.as_bytes())?;
    let (nonce, ciphertext) = encrypt_nsec(&nsec, &encryption_key)?;

    // Zeroize sensitive data
    encryption_key.zeroize();

    let entry = StoredKeyEntry {
        pubkey,
        mode: "password".to_string(),
        nonce,
        ciphertext,
        argon2_salt: salt.to_string(),
        created_at: get_current_timestamp()?,
        label,
    };

    keystore.keys.push(entry);
    save_keystore(&keystore)?;

    Ok(())
}

/// Store key with device-only protection (passwordless)
#[tauri::command]
fn store_key_without_password(nsec: String, label: Option<String>) -> Result<(), String> {
    // Validate nsec and get pubkey
    let secret_key = SecretKey::from_bech32(&nsec).map_err(|e| e.to_string())?;
    let keys = Keys::new(secret_key);
    let pubkey = keys.public_key().to_hex();

    // Load existing keystore
    let mut keystore = load_keystore()?;

    // Remove existing entry for this pubkey if present
    keystore.keys.retain(|k| k.pubkey != pubkey);

    // Derive key from device ID
    let mut encryption_key = derive_key_from_device()?;
    let (nonce, ciphertext) = encrypt_nsec(&nsec, &encryption_key)?;

    // Zeroize sensitive data
    encryption_key.zeroize();

    let entry = StoredKeyEntry {
        pubkey,
        mode: "device".to_string(),
        nonce,
        ciphertext,
        argon2_salt: String::new(),
        created_at: get_current_timestamp()?,
        label,
    };

    keystore.keys.push(entry);
    save_keystore(&keystore)?;

    Ok(())
}

/// Unlock a stored key by pubkey and login
#[tauri::command]
async fn unlock_stored_key(
    pubkey: Option<String>,
    password: Option<String>,
    state: State<'_, NostrState>,
) -> Result<NostrProfile, String> {
    let keystore = load_keystore()?;

    if keystore.keys.is_empty() {
        return Err("No stored keys found".to_string());
    }

    // Find the key to unlock
    let entry = match pubkey {
        Some(ref pk) => keystore
            .keys
            .iter()
            .find(|k| k.pubkey == *pk)
            .ok_or_else(|| format!("Key not found: {}", pk))?,
        None => keystore.keys.first().unwrap(), // Use first key if none specified
    };

    // Derive decryption key based on mode
    let mut decryption_key = match entry.mode.as_str() {
        "password" => {
            let password = password.ok_or("Password required for this key")?;
            derive_key_from_password(&password, entry.argon2_salt.as_bytes())?
        }
        "device" => derive_key_from_device()?,
        _ => return Err(format!("Unknown storage mode: {}", entry.mode)),
    };

    // Decrypt nsec
    let mut nsec = decrypt_nsec(&entry.nonce, &entry.ciphertext, &decryption_key)?;
    decryption_key.zeroize();

    // Parse and login
    let secret_key = SecretKey::from_bech32(&nsec).map_err(|e| e.to_string())?;
    nsec.zeroize();

    let keys = Keys::new(secret_key);

    // Verify pubkey matches
    let actual_pubkey = keys.public_key().to_hex();
    if actual_pubkey != entry.pubkey {
        return Err("Key verification failed - pubkey mismatch".to_string());
    }

    login_with_keys(keys, &state).await
}

/// Remove a stored key by pubkey
#[tauri::command]
fn remove_stored_key(pubkey: String) -> Result<(), String> {
    let mut keystore = load_keystore()?;

    let original_len = keystore.keys.len();
    keystore.keys.retain(|k| k.pubkey != pubkey);

    if keystore.keys.len() == original_len {
        return Err(format!("Key not found: {}", pubkey));
    }

    save_keystore(&keystore)?;
    Ok(())
}

/// Clear all stored keys
#[tauri::command]
fn clear_stored_key() -> Result<(), String> {
    let keystore_path = get_keystore_path()?;

    if keystore_path.exists() {
        fs::remove_file(&keystore_path).map_err(|e| e.to_string())?;
    }

    Ok(())
}

/// Update a key's label
#[tauri::command]
fn update_key_label(pubkey: String, label: Option<String>) -> Result<(), String> {
    let mut keystore = load_keystore()?;

    let entry = keystore
        .keys
        .iter_mut()
        .find(|k| k.pubkey == pubkey)
        .ok_or_else(|| format!("Key not found: {}", pubkey))?;

    entry.label = label;
    save_keystore(&keystore)?;

    Ok(())
}

/// Change key password or protection mode
#[tauri::command]
fn change_key_password(
    pubkey: String,
    current_password: Option<String>,
    new_password: Option<String>,
) -> Result<(), String> {
    let keystore = load_keystore()?;

    let entry = keystore
        .keys
        .iter()
        .find(|k| k.pubkey == pubkey)
        .ok_or_else(|| format!("Key not found: {}", pubkey))?;

    // Decrypt with current credentials
    let mut decryption_key = match entry.mode.as_str() {
        "password" => {
            let password = current_password.ok_or("Current password required")?;
            derive_key_from_password(&password, entry.argon2_salt.as_bytes())?
        }
        "device" => derive_key_from_device()?,
        _ => return Err(format!("Unknown storage mode: {}", entry.mode)),
    };

    let mut nsec = decrypt_nsec(&entry.nonce, &entry.ciphertext, &decryption_key)?;
    decryption_key.zeroize();

    let label = entry.label.clone();

    // Re-encrypt with new credentials
    match new_password {
        Some(password) if !password.is_empty() => {
            store_key_with_password(nsec.clone(), password, label)?;
        }
        _ => {
            store_key_without_password(nsec.clone(), label)?;
        }
    }

    nsec.zeroize();
    Ok(())
}

/// Get the app state directory for persistent key-value storage
fn get_appstate_dir() -> Result<PathBuf, String> {
    let proj_dirs = ProjectDirs::from("com", "podtards", "msp-studio")
        .ok_or("Could not determine app data directory")?;

    let appstate_dir = proj_dirs.data_dir().join("appstate");
    fs::create_dir_all(&appstate_dir).map_err(|e| e.to_string())?;

    Ok(appstate_dir)
}

/// Save arbitrary JSON data to the app state directory
#[tauri::command]
fn save_app_data(key: String, value: String) -> Result<(), String> {
    // Validate key to prevent path traversal
    if key.contains('/') || key.contains('\\') || key.contains("..") {
        return Err("Invalid key: must not contain path separators".to_string());
    }

    let appstate_dir = get_appstate_dir()?;
    let file_path = appstate_dir.join(format!("{}.json", key));
    fs::write(&file_path, value).map_err(|e| e.to_string())?;

    Ok(())
}

/// Load JSON data from the app state directory
#[tauri::command]
fn load_app_data(key: String) -> Result<Option<String>, String> {
    if key.contains('/') || key.contains('\\') || key.contains("..") {
        return Err("Invalid key: must not contain path separators".to_string());
    }

    let appstate_dir = get_appstate_dir()?;
    let file_path = appstate_dir.join(format!("{}.json", key));

    if !file_path.exists() {
        return Ok(None);
    }

    let content = fs::read_to_string(&file_path).map_err(|e| e.to_string())?;
    Ok(Some(content))
}

/// Delete data from the app state directory
#[tauri::command]
fn delete_app_data(key: String) -> Result<(), String> {
    if key.contains('/') || key.contains('\\') || key.contains("..") {
        return Err("Invalid key: must not contain path separators".to_string());
    }

    let appstate_dir = get_appstate_dir()?;
    let file_path = appstate_dir.join(format!("{}.json", key));

    if file_path.exists() {
        fs::remove_file(&file_path).map_err(|e| e.to_string())?;
    }

    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(NostrState {
            keys: Mutex::new(None),
            client: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            nostr_login_nsec,
            nostr_login_hex,
            nostr_logout,
            nostr_get_pubkey,
            nostr_sign_event,
            nostr_publish_event,
            nostr_fetch_events,
            save_feed_local,
            load_feed_local,
            list_feeds_local,
            delete_feed_local,
            get_feeds_directory,
            blossom_upload,
            blossom_upload_file,
            blossom_delete,
            blossom_list,
            list_stored_keys,
            check_stored_key,
            store_key_with_password,
            store_key_without_password,
            unlock_stored_key,
            remove_stored_key,
            clear_stored_key,
            update_key_label,
            change_key_password,
            save_app_data,
            load_app_data,
            delete_app_data,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod local_feed_tests;

#[cfg(test)]
mod user_agent_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn user_agent_has_the_standard_form() {
        let ua = user_agent_for("0.1.121");
        assert_eq!(
            ua,
            "MSPStudio/0.1.121 (+https://github.com/ChadFarrow/MSP-2.0-Desktop-App)"
        );
        assert!(!ua.contains('@'));
        assert!(!ua.to_lowercase().contains("mozilla"));
    }

    #[test]
    fn version_comes_from_tauri_conf() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let version = conf["version"].as_str().unwrap();
        assert_eq!(version.split('.').count(), 3, "tauri.conf.json version: {}", version);
        assert_eq!(conf["productName"].as_str().unwrap().replace(' ', ""), APP_NAME);
    }

    #[test]
    fn client_sends_the_user_agent() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .unwrap();
            String::from_utf8_lossy(&buf[..n]).to_string()
        });

        let client = http_client_for("9.8.7").unwrap();
        let status = tauri::async_runtime::block_on(async move {
            client.get(format!("http://{}/list/x", addr)).send().await.unwrap().status()
        });
        assert!(status.is_success());

        let request = server.join().unwrap().to_lowercase();
        assert!(
            request.contains(
                "user-agent: mspstudio/9.8.7 (+https://github.com/chadfarrow/msp-2.0-desktop-app)"
            ),
            "request was: {}",
            request
        );
    }
}
