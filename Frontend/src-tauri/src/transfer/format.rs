//! 项目包 v1。列白名单同时用于导出、校验和参数化写入；不从外部文件取 SQL 标识符。

use super::MAX_BYTES;
use crate::domain;
use chrono::{DateTime, NaiveDate};
use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fmt;

const FORMAT: &str = "storyweave";
const VERSION: u64 = 1;
pub(super) const TOO_LARGE: &str = "项目包超过 64 MiB，请缩小后重试。";

pub(super) struct Table {
    pub key: &'static str,
    pub sql: &'static str,
    columns: &'static str,
}

impl Table {
    pub fn columns(&self) -> impl Iterator<Item = &'static str> {
        self.columns.split_ascii_whitespace()
    }
}

// 项目本身不携带本地 ID。子对象的 ID 只在项目内使用，保留以维持所有关联。
pub(super) const META: Table = Table {
    key: "project",
    sql: "project_meta",
    columns: "name description created_at updated_at",
};

// 父表在子表之前，便于在开启外键的连接上依次插入。数组顺序不替代 sort_order。
#[rustfmt::skip]
pub(super) const TABLES: &[Table] = &[
    Table { key: "characters", sql: "characters", columns: "id name aliases_json role appearance personality goal background notes status birth_date created_at updated_at" },
    Table { key: "events", sql: "events", columns: "id title description story_time sort_order created_at updated_at" },
    Table { key: "arcs", sql: "story_arcs", columns: "id title kind summary sort_order created_at updated_at" },
    Table { key: "chapters", sql: "chapters", columns: "id title status summary content sort_order story_date created_at updated_at" },
    Table { key: "notes", sql: "notes", columns: "id title content tags_json sort_order created_at updated_at" },
    Table { key: "scenes", sql: "scenes", columns: "id chapter_id title summary story_time sort_order story_date created_at updated_at" },
    Table { key: "relations", sql: "relations", columns: "id source_id target_id type description is_directional span created_at updated_at" },
    Table { key: "event_participants", sql: "event_participants", columns: "event_id character_id role" },
    Table { key: "arc_events", sql: "arc_events", columns: "arc_id event_id sort_order" },
    Table { key: "chapter_characters", sql: "chapter_characters", columns: "chapter_id character_id" },
    Table { key: "chapter_events", sql: "chapter_events", columns: "chapter_id event_id" },
    Table { key: "layouts", sql: "graph_layouts", columns: "id viewport_json nodes_json updated_at" },
    Table { key: "vocab", sql: "project_vocab", columns: "category label sort_order" },
];

pub(super) fn field(column: &str) -> &str {
    column.strip_suffix("_json").unwrap_or(column)
}

pub(super) fn envelope() -> Value {
    json!({"format": FORMAT, "version": VERSION})
}

pub(super) fn parse(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err(TOO_LARGE.into());
    }
    let StrictJson(doc) =
        serde_json::from_slice(bytes).map_err(|_| "项目包 JSON 不完整、格式错误或字段重复。")?;
    validate(&doc)?;
    Ok(doc)
}

pub(super) fn validate(doc: &Value) -> Result<(), String> {
    if doc["format"] != FORMAT {
        return Err("请选择墨织 JSON 项目包。".into());
    }
    if doc["version"].as_u64() != Some(VERSION) {
        return Err("不支持这个项目包版本，请检查应用版本。".into());
    }
    if doc
        .as_object()
        .is_none_or(|obj| obj.len() != TABLES.len() + 3)
    {
        return Err("项目包缺少数据或包含未知字段。".into());
    }
    check_fields(&META, &doc[META.key])?;
    // 记录 ID 所属类型，引用到其他类型的同名对象也视为悬空。
    let mut ids = HashMap::new();
    for table in TABLES {
        let rows = doc[table.key]
            .as_array()
            .ok_or_else(|| format!("项目包的 {} 缺失或不是数组。", table.key))?;
        let mut links = HashSet::new();
        for row in rows {
            check_fields(table, row)?;
            if let Some(id) = row["id"].as_str() {
                if ids.insert(id, table.key).is_some() {
                    return Err(format!("{} 中有重复的 ID。", table.key));
                }
            } else {
                // 所有关联表和词表均以前两列为复合主键。
                let mut parts = table.columns().take(2).filter_map(|c| row[c].as_str());
                if !links.insert((parts.next(), parts.next())) {
                    return Err(format!("{} 中有重复的关联或词条。", table.key));
                }
            }
            for (column, target) in [
                ("source_id", "characters"),
                ("target_id", "characters"),
                ("character_id", "characters"),
                ("chapter_id", "chapters"),
                ("event_id", "events"),
                ("arc_id", "arcs"),
            ] {
                if let Some(id) = row[column].as_str() {
                    if ids.get(id) != Some(&target) {
                        return Err(format!("{} 引用了不存在的对象。", table.key));
                    }
                }
            }
            if table.key == "relations" && row["source_id"] == row["target_id"] {
                return Err("关系的两端不能是同一人物。".into());
            }
            if let Some(nodes) = row["nodes"].as_object() {
                if nodes
                    .keys()
                    .any(|id| ids.get(id.as_str()) != Some(&"characters"))
                {
                    return Err("布局引用了不存在的人物。".into());
                }
            }
        }
    }
    Ok(())
}

fn check_fields(table: &Table, row: &Value) -> Result<(), String> {
    let object = row
        .as_object()
        .ok_or_else(|| format!("{} 中有无效记录。", table.key))?;
    let mut matched = 0;
    for column in table.columns() {
        let key = field(column);
        if !object.contains_key(key) && matches!(column, "birth_date" | "story_date") {
            continue;
        }
        let v = &row[key];
        let valid = match column {
            "id" | "character_id" | "source_id" | "target_id" | "event_id" | "chapter_id"
            | "arc_id" => v.as_str().is_some_and(|s| {
                !s.is_empty()
                    && s.len() <= 128
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            }),
            "name" | "title" => v.as_str().is_some_and(|s| !s.trim().is_empty()),
            "label" | "kind" | "type" | "status" | "span" => v
                .as_str()
                .is_some_and(|s| domain::require_vocab_label(s).is_ok()),
            "category" => matches!(
                v.as_str(),
                Some(
                    "character_status"
                        | "relation_types"
                        | "relation_spans"
                        | "arc_kinds"
                        | "chapter_status"
                )
            ),
            "created_at" | "updated_at" => v
                .as_str()
                .is_some_and(|s| DateTime::parse_from_rfc3339(s).is_ok()),
            "birth_date" | "story_date" => v.is_null() || v.as_str().is_some_and(valid_date),
            "story_time" => v.is_null() || v.is_string(),
            "sort_order" => v
                .as_i64()
                .is_some_and(|n| n.unsigned_abs() <= 9_007_199_254_740_991),
            "is_directional" => v.is_boolean(),
            "aliases_json" | "tags_json" => v
                .as_array()
                .is_some_and(|items| items.iter().all(Value::is_string)),
            "viewport_json" => position(v, 3) && v["zoom"].as_f64().is_some_and(|n| n > 0.0),
            "nodes_json" => v
                .as_object()
                .is_some_and(|nodes| nodes.values().all(|p| position(p, 2))),
            _ => v.is_string(),
        };
        if !valid || !object.contains_key(key) {
            return Err(format!("项目包的 {}.{} 字段缺失或无效。", table.key, key));
        }
        matched += 1;
    }
    if matched != object.len() {
        return Err(format!("{} 中包含未知字段。", table.key));
    }
    Ok(())
}

fn position(v: &Value, count: usize) -> bool {
    v.as_object().is_some_and(|obj| obj.len() == count) && v["x"].is_number() && v["y"].is_number()
}

fn valid_date(s: &str) -> bool {
    let b = s.as_bytes();
    if !matches!(b.len(), 4 | 10) || !b[..4].iter().all(u8::is_ascii_digit) || &b[..4] == b"0000" {
        return false;
    }
    b.len() == 4
        || (b[4] == b'-'
            && b[7] == b'-'
            && b[5..7].iter().chain(&b[8..]).all(u8::is_ascii_digit)
            && NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok())
}

// 直接解析为 Value 会让同名字段静默覆盖前值（包括 nodes 的人物 ID）。
pub(super) struct StrictJson(pub Value);

impl<'de> Deserialize<'de> for StrictJson {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        d.deserialize_any(JsonVisitor).map(Self)
    }
}

struct JsonVisitor;

impl<'de> Visitor<'de> for JsonVisitor {
    type Value = Value;

    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("JSON")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Value, A::Error> {
        let mut result = Map::new();
        while let Some(key) = map.next_key::<String>()? {
            if result.contains_key(&key) {
                return Err(de::Error::custom("重复字段"));
            }
            result.insert(key, map.next_value::<StrictJson>()?.0);
        }
        Ok(Value::Object(result))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Value, A::Error> {
        let mut items = Vec::new();
        while let Some(StrictJson(item)) = seq.next_element()? {
            items.push(item);
        }
        Ok(Value::Array(items))
    }
    fn visit_str<E>(self, s: &str) -> Result<Value, E> {
        Ok(s.into())
    }
    fn visit_bool<E>(self, b: bool) -> Result<Value, E> {
        Ok(b.into())
    }
    fn visit_i64<E>(self, n: i64) -> Result<Value, E> {
        Ok(n.into())
    }
    fn visit_u64<E>(self, n: u64) -> Result<Value, E> {
        Ok(n.into())
    }
    fn visit_f64<E>(self, n: f64) -> Result<Value, E> {
        Ok(n.into())
    }
    fn visit_unit<E>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }
}
