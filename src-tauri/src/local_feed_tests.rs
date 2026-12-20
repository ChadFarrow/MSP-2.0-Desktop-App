//! Saving a feed to the local feeds folder: which file name it gets, and what a
//! failed write leaves behind. Each test has its own temp folder, never the app's.

use super::*;

struct FeedsDir(PathBuf);

impl FeedsDir {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("msp-feeds-test-{}", Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        FeedsDir(dir)
    }

    /// The names on disk, spelled as they are there, also a forgotten temp file.
    fn files(&self) -> Vec<String> {
        let mut names = names_in(&self.0).unwrap();
        names.sort();
        names
    }

    fn put(&self, name: &str, text: &str) {
        fs::write(self.0.join(name), text).unwrap();
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.0.join(name)).unwrap()
    }

    fn try_save(
        &self,
        current: Option<&LocalFeed>,
        file_name: Option<&str>,
        title: &str,
        xml: String,
    ) -> Result<LocalFeed, String> {
        let current = current.map(|f| LocalFeedRef { id: f.id.clone(), guid: f.guid.clone() });
        let file_name = file_name.map(str::to_string);
        save_feed_in(&self.0, current, file_name, title.to_string(), "album".to_string(), xml)
    }

    /// Save a feed whose title and GUID are in its XML, as the app does.
    fn save(&self, current: Option<&LocalFeed>, file_name: Option<&str>, title: &str, guid: &str) -> LocalFeed {
        self.try_save(current, file_name, title, feed(title, guid)).unwrap()
    }

    fn load(&self, id: &str) -> LocalFeed {
        load_feed_in(&self.0, id.to_string()).unwrap()
    }
}

impl Drop for FeedsDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn feed(title: &str, guid: &str) -> String {
    format!(
        "<?xml version=\"1.0\"?><rss><channel><title>{}</title><podcast:guid>{}</podcast:guid></channel></rss>",
        title, guid
    )
}

#[test]
fn a_new_feed_is_named_after_its_title_in_lower_case() {
    let dir = FeedsDir::new();
    let saved = dir.save(None, None, "My Album (Live)!", "a");
    assert_eq!(saved.id, "my_album_live");
    assert_eq!(saved.file_name.as_deref(), Some("my_album_live.xml"));
    assert_eq!(dir.files(), ["my_album_live.xml"]);
}

#[test]
fn title_stems() {
    for (title, stem) in [
        ("My Album", "my_album"),
        ("  __Re-Issue,  Vol. 2__ ", "re-issue_vol_2"),
        ("東京の夜", "東京の夜"),
        ("Мой Альбом", "мой_альбом"),
        ("Café ÜBER", "café_über"),
        ("../../Etc/Passwd", "etc_passwd"),
        ("!!! ???", "untitled"),
        ("", "untitled"),
        // Devices on Windows, not files.
        ("Con", "con_feed"),
        ("LPT1", "lpt1_feed"),
        ("Console", "console"),
    ] {
        assert_eq!(title_stem(title), stem, "title: {:?}", title);
    }
    assert_eq!(title_stem(&"A".repeat(500)).len(), MAX_TITLE_STEM_BYTES);
    // Three bytes a letter: the cut never falls inside one.
    assert_eq!(title_stem(&"東".repeat(500)).chars().count(), MAX_TITLE_STEM_BYTES / 3);
}

#[test]
fn a_very_long_title_can_be_saved() {
    let dir = FeedsDir::new();
    let first = dir.save(None, None, &"東".repeat(500), "a");
    let second = dir.save(None, None, &"東".repeat(500), "b");
    assert_ne!(first.id, second.id);
    assert_eq!(dir.files().len(), 2);
}

#[test]
fn a_feed_keeps_its_first_name_when_the_title_changes() {
    let dir = FeedsDir::new();
    let first = dir.save(None, None, "My Album", "a");
    let second = dir.save(Some(&first), None, "Another Title", "a");
    let third = dir.save(Some(&second), Some("feed.xml"), "A Third Title", "a");
    assert_eq!(third.id, "my_album");
    assert_eq!(dir.files(), ["my_album.xml"]);
    assert_eq!(dir.read("my_album.xml"), feed("A Third Title", "a"));
}

#[test]
fn a_name_that_the_user_already_has_is_never_changed() {
    let dir = FeedsDir::new();
    dir.put("My_Album.xml", &feed("My Album", "a"));
    dir.put("feed (2).xml", &feed("Dropped In", "b"));

    let saved = dir.save(Some(&dir.load("My_Album")), None, "My Album", "a");
    assert_eq!(saved.id, "My_Album");
    let saved = dir.save(Some(&dir.load("feed (2)")), None, "New Title", "b");
    assert_eq!(saved.id, "feed (2)");

    // Read back from disk: macOS and Windows would open either spelling.
    assert_eq!(dir.files(), ["My_Album.xml", "feed (2).xml"]);
    assert_eq!(dir.read("My_Album.xml"), feed("My Album", "a"));
}

#[test]
fn a_new_feed_never_replaces_a_file_that_differs_in_case_only() {
    let dir = FeedsDir::new();
    let old = feed("My Album", "a");
    dir.put("My_Album.xml", &old);
    dir.put("Feed.XML", "not listed by the app, but still the user's file");

    assert_eq!(dir.save(None, None, "My Album", "b").id, "my_album_2");
    assert_eq!(dir.save(None, Some("feed.xml"), "Other", "c").id, "other");
    assert_eq!(dir.files(), ["Feed.XML", "My_Album.xml", "my_album_2.xml", "other.xml"]);
    assert_eq!(dir.read("My_Album.xml"), old);
}

#[test]
fn an_id_in_another_case_does_not_reach_the_file() {
    let dir = FeedsDir::new();
    let old = feed("My Album", "a");
    dir.put("My_Album.xml", &old);
    let mut stale = dir.load("My_Album");
    stale.id = "my_album".to_string();
    assert_eq!(dir.save(Some(&stale), None, "My Album", "a").id, "my_album_2");
    assert_eq!(dir.read("My_Album.xml"), old);
}

#[test]
fn two_feeds_with_the_same_title_get_two_files() {
    let dir = FeedsDir::new();
    let one = dir.save(None, None, "Live", "a");
    let two = dir.save(None, None, "Live", "b");
    let three = dir.save(None, None, "LIVE", "c");
    assert_eq!([&one.id, &two.id, &three.id], ["live", "live_2", "live_3"]);

    // Each one still saves over its own file.
    dir.save(Some(&two), None, "Live", "b");
    dir.save(Some(&one), None, "Live", "a");
    assert_eq!(dir.files(), ["live.xml", "live_2.xml", "live_3.xml"]);
    assert_eq!(dir.read("live.xml"), feed("Live", "a"));
    assert_eq!(dir.read("live_2.xml"), feed("Live", "b"));
}

#[test]
fn a_title_with_no_latin_letter_keeps_its_letters() {
    let dir = FeedsDir::new();
    let one = dir.save(None, None, "東京の夜", "a");
    let two = dir.save(None, None, "Мой Альбом", "b");
    assert_eq!([&one.id, &two.id], ["東京の夜", "мой_альбом"]);
    assert_eq!(dir.save(Some(&one), None, "夜", "a").id, "東京の夜");
    assert_eq!(dir.load("東京の夜").title, "夜");
    assert_eq!(list_feeds_in(&dir.0).unwrap().len(), 2);
}

#[test]
fn an_imported_feed_keeps_its_own_file_name() {
    let dir = FeedsDir::new();
    let saved = dir.save(None, Some("My Feed-01.xml"), "Some Title", "a");
    assert_eq!(saved.id, "My Feed-01");
    assert_eq!(dir.files(), ["My Feed-01.xml"]);
    assert_eq!(dir.save(Some(&saved), Some("My Feed-01.xml"), "New Title", "a").id, "My Feed-01");
    assert_eq!(dir.files(), ["My Feed-01.xml"]);
}

#[test]
fn an_imported_name_that_another_feed_has_gives_way_to_the_title() {
    let dir = FeedsDir::new();
    dir.save(None, Some("feed.xml"), "One", "a");
    assert_eq!(dir.save(None, Some("feed.xml"), "Two", "b").id, "two");
    assert_eq!(dir.save(None, Some("Feed.xml"), "Two", "c").id, "two_2");
    assert_eq!(dir.read("feed.xml"), feed("One", "a"));
}

#[test]
fn imported_stems() {
    for (name, stem) in [
        ("feed.xml", Some("feed")),
        ("Feed.XML", Some("Feed")),
        ("podcast.rss", Some("podcast")),
        ("feed", Some("feed")),
        ("feed.xml.xml", Some("feed.xml")),
        ("Vol. 2.xml", Some("Vol. 2")),
        ("東京.xml", Some("東京")),
        ("", None),
        (".xml", None),
        ("..", None),
        (".hidden.xml", None),
        ("../feed.xml", None),
        ("a/b.xml", None),
        ("a\\b.xml", None),
        ("a:b.xml", None),
        ("fe\ned.xml", None),
        ("CON.xml", None),
        ("nul.tar.xml", None),
    ] {
        assert_eq!(imported_stem(name), stem, "name: {:?}", name);
    }
    assert_eq!(imported_stem(&"a".repeat(251)), None);
}

#[test]
fn a_path_from_outside_never_leaves_the_folder() {
    let dir = FeedsDir::new();
    let feeds = FeedsDir(dir.0.join("feeds"));
    fs::create_dir(&feeds.0).unwrap();
    let outside = feed("Outside", "a");
    dir.put("outside.xml", &outside);
    dir.put("outside.json", "{}");
    let current = LocalFeed { id: "../outside".to_string(), guid: Some("a".to_string()), ..blank() };
    let saved = feeds.save(Some(&current), Some("../outside.xml"), "Inside", "a");
    assert_eq!(saved.id, "inside");
    assert_eq!(feeds.files(), ["inside.xml"]);
    assert_eq!(dir.files(), ["feeds", "outside.json", "outside.xml"]);
    assert_eq!(dir.read("outside.xml"), outside);
}

#[test]
fn an_id_never_leads_out_of_the_folder() {
    let dir = FeedsDir::new();
    let feeds = FeedsDir(dir.0.join("feeds"));
    fs::create_dir(&feeds.0).unwrap();
    dir.put("keystore.json", "keys");
    dir.put("outside.xml", &feed("Outside", "a"));
    let absolute = dir.0.join("outside").to_string_lossy().to_string();
    for id in ["../keystore", "../outside", "x/../../outside", "", ".", "..", &absolute] {
        assert!(load_feed_in(&feeds.0, id.to_string()).is_err(), "load {:?}", id);
        assert!(delete_feed_in(&feeds.0, id.to_string()).is_err(), "delete {:?}", id);
    }

    // A .json in the folder is listed under its own name, whatever its text claims.
    let crafted = LocalFeed { id: "../keystore".to_string(), title: "Nice".to_string(), ..blank() };
    feeds.put("crafted.json", &serde_json::to_string(&crafted).unwrap());
    let listed = list_feeds_in(&feeds.0).unwrap();
    assert_eq!(listed[0].id, "crafted");
    assert_eq!(feeds.load("crafted").id, "crafted");
    delete_feed_in(&feeds.0, listed[0].id.clone()).unwrap();
    assert!(feeds.files().is_empty());
    assert_eq!(dir.files(), ["feeds", "keystore.json", "outside.xml"]);
}

#[test]
fn a_feed_with_any_name_can_be_deleted() {
    let dir = FeedsDir::new();
    for name in ["Feed (Live) .xml", ".hidden.xml", "a..b.xml"] {
        dir.put(name, &feed("T", "a"));
    }
    for listed in list_feeds_in(&dir.0).unwrap() {
        delete_feed_in(&dir.0, listed.id).unwrap();
    }
    assert!(dir.files().is_empty());
}

fn blank() -> LocalFeed {
    LocalFeed {
        id: String::new(),
        title: String::new(),
        feed_type: "album".to_string(),
        xml: String::new(),
        created_at: 0,
        updated_at: 0,
        guid: None,
        file_name: None,
    }
}

#[test]
fn a_file_that_holds_another_feed_now_is_not_replaced() {
    let dir = FeedsDir::new();
    let saved = dir.save(None, None, "My Album", "a");
    let other = feed("Dropped In", "b");
    dir.put("my_album.xml", &other);
    assert_eq!(dir.save(Some(&saved), None, "My Album", "a").id, "my_album_2");
    assert_eq!(dir.read("my_album.xml"), other);
}

#[test]
fn a_feed_with_a_new_guid_is_still_in_its_own_file() {
    let dir = FeedsDir::new();
    let first = dir.save(None, None, "My Album", "not-a-uuid");
    let second = dir.save(Some(&first), None, "My Album", "fixed");
    let third = dir.save(Some(&second), None, "My Album", "fixed");
    assert_eq!(third.id, "my_album");
    assert_eq!(dir.files(), ["my_album.xml"]);
}

#[test]
fn a_feed_with_no_guid_keeps_its_file() {
    let dir = FeedsDir::new();
    dir.put("plain.xml", "<rss><channel><title>Plain</title></channel></rss>");
    let opened = dir.load("plain");
    assert_eq!(opened.guid, None);
    assert_eq!(dir.save(Some(&opened), None, "Plain", "now-it-has-one").id, "plain");
}

#[test]
fn a_feed_whose_file_is_gone_gets_its_name_back() {
    let dir = FeedsDir::new();
    let saved = dir.save(None, None, "My Album", "a");
    fs::remove_file(dir.0.join("my_album.xml")).unwrap();
    assert_eq!(dir.save(Some(&saved), None, "New Title", "a").id, "my_album");
}

#[test]
fn a_failed_write_leaves_the_old_file() {
    let dir = FeedsDir::new();
    // A folder in the way of the rename: the write itself works, the last step does not.
    let blocked = dir.0.join("blocked.xml");
    fs::create_dir(&blocked).unwrap();
    fs::write(blocked.join("inside"), "x").unwrap();
    assert!(write_whole_file(&blocked, "new").is_err());
    assert_eq!(dir.files(), ["blocked.xml"], "the temp file must go");
}

#[cfg(unix)]
#[test]
fn a_save_that_fails_loses_nothing() {
    use std::os::unix::fs::PermissionsExt;
    let dir = FeedsDir::new();
    let saved = dir.save(None, None, "My Album", "a");
    dir.put("old.json", &serde_json::to_string(&LocalFeed { id: "old".to_string(), ..blank() }).unwrap());
    let legacy = dir.load("old");

    let mode = |mode| fs::set_permissions(&dir.0, fs::Permissions::from_mode(mode)).unwrap();
    mode(0o555);
    let same_title = dir.try_save(Some(&saved), None, "My Album", feed("My Album", "a"));
    let new_title = dir.try_save(Some(&saved), None, "New Title", feed("New Title", "a"));
    let old_format = dir.try_save(Some(&legacy), None, "Old", feed("Old", "o"));
    mode(0o755);

    assert!(same_title.is_err() && new_title.is_err() && old_format.is_err());
    assert_eq!(dir.files(), ["my_album.xml", "old.json"]);
    assert_eq!(dir.read("my_album.xml"), feed("My Album", "a"));
}

#[test]
fn a_feed_of_the_old_json_format_moves_to_an_xml_file() {
    let dir = FeedsDir::new();
    // As an old version wrote it: no guid, no file_name.
    dir.put(
        "1234-uuid.json",
        r#"{"id":"1234-uuid","title":"Old","feed_type":"album","xml":"<rss/>","created_at":1,"updated_at":2}"#,
    );
    dir.put("1234-uuid.meta.json", "{}");
    let opened = dir.load("1234-uuid");
    assert_eq!(opened.file_name, None);
    assert_eq!(dir.save(Some(&opened), None, "Old Album", "a").id, "old_album");
    assert_eq!(dir.files(), ["old_album.xml"]);
}

#[test]
fn every_saved_feed_can_be_listed_and_opened() {
    let dir = FeedsDir::new();
    for (name, guid) in [("feed.xml.xml", "a"), ("Feed (Live).rss", "b"), ("東京.xml", "c")] {
        dir.save(None, Some(name), "T", guid);
    }
    let mut guids: Vec<_> = list_feeds_in(&dir.0)
        .unwrap()
        .iter()
        .map(|f| dir.load(&f.id).guid.unwrap())
        .collect();
    guids.sort();
    assert_eq!(guids, ["a", "b", "c"]);
}
