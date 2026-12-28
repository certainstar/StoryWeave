use super::*;
use crate::db;
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageFormat};
use serde_json::{json, Value};
use std::io::Cursor;

pub(crate) fn asset(format: ImageFormat, width: u32) -> String {
    let mut image = Cursor::new(Vec::new());
    DynamicImage::new_rgb8(width, 2)
        .write_to(&mut image, format)
        .unwrap();
    json!(format!(
        "data:{};base64,{}",
        format.to_mime_type(),
        STANDARD.encode(image.into_inner())
    ))
    .to_string()
}

pub(crate) fn map() -> Value {
    json!({
        "id":"m", "title":"河畔", "width":1200, "height":840,
        "layers":[{"id":"l", "name":"地点", "visible":true, "locked":false, "opacity":0.8,
            "features":[{"id":"f","type":"place","points":[[12.5,32]],"label":"渡口",
                         "worldId":"m","chapterId":"gone","color":"ink"}]}]
    })
}

pub(crate) fn populate(conn: &Connection) -> Result<(), ApiError> {
    put(conn, "settings", "workspace", r#"{"views":["overview"]}"#)?;
    put(
        conn,
        "world",
        "m",
        &json!({
            "title":"渡口", "category":"地理", "body":"江南",
            "characterIds":["gone"], "chapterIds":["gone"]
        })
        .to_string(),
    )?;
    put(
        conn,
        "thread",
        "m",
        &json!({
            "title":"渡船", "notes":"船夫的来历",
            "steps":[{"id":"s","chapterId":"gone","stage":"plant","note":"旧章文字"}]
        })
        .to_string(),
    )?;
    put(conn, "map", "m", &map().to_string())?;
    put(conn, "asset", "m", &asset(ImageFormat::WebP, 3))
}

#[test]
fn upsert_lazy_assets_compound_keys_and_soft_links() {
    let conn = Connection::open_in_memory().unwrap();
    db::migrate(&conn).unwrap();
    assert!(put(&conn, "asset", "m", &asset(ImageFormat::Png, 2)).is_err());
    populate(&conn).unwrap();
    let rows = list(&conn).unwrap();
    assert_eq!(rows.len(), 4);
    assert!(rows.iter().all(|r| r.kind != "asset"));
    let original = get(&conn, "map", "m").unwrap();
    delete(&conn, "world", "m").unwrap();
    assert_eq!(get(&conn, "map", "m").unwrap(), original);
    for format in [ImageFormat::Jpeg, ImageFormat::Png, ImageFormat::WebP] {
        let data = asset(format, 2);
        put(&conn, "asset", "m", &data).unwrap();
        assert_eq!(get(&conn, "asset", "m").unwrap(), Some(data));
    }
    delete(&conn, "map", "m").unwrap();
    assert_eq!(get(&conn, "asset", "m").unwrap(), None);
    assert_eq!(get(&conn, "map", "m").unwrap(), None);
    assert!(get(&conn, "thread", "m")
        .unwrap()
        .unwrap()
        .contains("旧章文字"));
    assert!(get(&conn, "unknown", "m").is_err());
    assert!(delete(&conn, "settings", "other").is_err());
}

#[test]
fn invalid_writes_never_replace_the_previous_data() {
    let conn = Connection::open_in_memory().unwrap();
    db::migrate(&conn).unwrap();
    populate(&conn).unwrap();
    let previous = get(&conn, "map", "m").unwrap();
    for (field, value) in [
        ("/id", json!("unrelated")),
        ("/height", json!(0)),
        ("/layers/0/opacity", json!(1.1)),
        ("/layers/0/visible", json!(1)),
        ("/layers/0/features/0/points", json!([[1]])),
        ("/layers/0/features/0/points", json!([[1, 9999]])),
        ("/layers/0/features/0/chapterId", json!([])),
        ("/layers/0/features/0/type", json!("other")),
    ] {
        let mut bad = map();
        *bad.pointer_mut(field).unwrap() = value;
        assert!(put(&conn, "map", "m", &bad.to_string()).is_err());
    }
    assert_eq!(get(&conn, "map", "m").unwrap(), previous);
    let previous = get(&conn, "asset", "m").unwrap();
    for bad in [
        json!("file:///tmp/map.png").to_string(),
        json!("data:image/svg+xml;base64,YQ==").to_string(),
        json!("data:image/png;base64,%%%").to_string(),
        json!("data:image/png;base64,iVBORw0KGgo=").to_string(),
        asset(ImageFormat::Png, 2).replace("image/png", "image/jpeg"),
        asset(ImageFormat::Png, 4097),
        json!(format!(
            "data:image/png;base64,{}",
            "A".repeat(3 * 1024 * 1024)
        ))
        .to_string(),
    ] {
        assert!(put(&conn, "asset", "m", &bad).is_err());
    }
    assert_eq!(get(&conn, "asset", "m").unwrap(), previous);
    for bad in [
        r#"{"views":["overview","overview"]}"#,
        r#"{"views":["other"]}"#,
        r#"{"views":[],"views":[]}"#,
        r#"{"views":[1]}"#,
    ] {
        assert!(put(&conn, "settings", "workspace", bad).is_err());
    }
}
