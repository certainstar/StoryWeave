//! 桌面写入、项目包预览/导入/导出和快照恢复使用同一套校验。

use crate::{error::ApiError, strict_json::StrictJson};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use serde_json::Value;
use std::{collections::HashSet, io::Cursor};

// 与地图编辑器的压缩输出约束一致，导入的项目包不能绕过这一步。
const MAX_IMAGE_BYTES: usize = 2 * 1024 * 1024;
const MAX_EDGE: u32 = 4096;
const VIEWS: &[&str] = &[
    "overview",
    "characters",
    "graph",
    "arcs",
    "timeline",
    "chapters",
    "notes",
    "reader",
    "world",
    "maps",
    "foreshadowing",
];

fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

pub(super) fn check_key(kind: &str, id: &str) -> Result<(), ApiError> {
    match kind {
        "settings" if id == "workspace" => Ok(()),
        "world" | "thread" | "map" | "asset" if valid_id(id) => Ok(()),
        _ => Err(ApiError::validation(
            "INVALID_STUDIO_KEY",
            "工作台资料类型或标识无效。",
        )),
    }
}

pub(crate) fn check_data(kind: &str, id: &str, data: &str) -> Result<(), ApiError> {
    check_key(kind, id)?;
    let invalid = || {
        ApiError::validation(
            "INVALID_STUDIO_DATA",
            "工作台资料缺少字段、格式错误或标识重复。",
        )
    };
    let StrictJson(v) = serde_json::from_str(data).map_err(|_| invalid())?;
    if kind == "asset" {
        return check_image(v.as_str().ok_or_else(invalid)?);
    }
    // 编辑器可能同时携带行 ID。允许省略，但不允许与主键不一致。
    if v.get("id").is_some_and(|value| value != id)
        || (kind != "settings" && !v["title"].is_string())
    {
        return Err(invalid());
    }
    let valid = match kind {
        "settings" => unique_strings(&v["views"], |s| VIEWS.contains(&s)),
        "world" => {
            v["category"].is_string()
                && v["body"].is_string()
                && unique_strings(&v["characterIds"], valid_id)
                && unique_strings(&v["chapterIds"], valid_id)
        }
        "thread" => {
            let mut ids = HashSet::new();
            v["notes"].is_string()
                && v["steps"].as_array().is_some_and(|steps| {
                    steps.iter().all(|step| {
                        unique_id(step, &mut ids)
                            && step["chapterId"]
                                .as_str()
                                .is_some_and(|s| s.is_empty() || valid_id(s))
                            && matches!(
                                step["stage"].as_str(),
                                Some("plant" | "develop" | "resolve")
                            )
                            && step["note"].is_string()
                    })
                })
        }
        "map" => valid_map(&v),
        _ => false,
    };
    valid.then_some(()).ok_or_else(invalid)
}

fn unique_strings(value: &Value, check: impl Fn(&str) -> bool) -> bool {
    let mut seen = HashSet::new();
    value.as_array().is_some_and(|items| {
        items
            .iter()
            .all(|v| v.as_str().is_some_and(|s| check(s) && seen.insert(s)))
    })
}

fn unique_id<'a>(item: &'a Value, ids: &mut HashSet<&'a str>) -> bool {
    item["id"]
        .as_str()
        .is_some_and(|s| valid_id(s) && ids.insert(s))
}

fn valid_map(map: &Value) -> bool {
    let (Some(w), Some(h), Some(layers)) = (
        map["width"].as_u64(),
        map["height"].as_u64(),
        map["layers"].as_array(),
    ) else {
        return false;
    };
    if w == 0 || h == 0 || w > u64::from(MAX_EDGE) || h > u64::from(MAX_EDGE) {
        return false;
    }
    let mut layer_ids = HashSet::new();
    let mut feature_ids = HashSet::new();
    for layer in layers {
        let Some(features) = layer["features"].as_array() else {
            return false;
        };
        if !unique_id(layer, &mut layer_ids)
            || !layer["name"].is_string()
            || !layer["visible"].is_boolean()
            || !layer["locked"].is_boolean()
            || !layer["opacity"]
                .as_f64()
                .is_some_and(|n| (0.0..=1.0).contains(&n))
        {
            return false;
        }
        for feature in features {
            if !unique_id(feature, &mut feature_ids)
                || !feature["label"].is_string()
                || !matches!(
                    feature["type"].as_str(),
                    Some(
                        "mountain"
                            | "forest"
                            | "river"
                            | "road"
                            | "route"
                            | "region"
                            | "place"
                            | "text"
                    )
                )
                || !["worldId", "chapterId"].iter().all(|key| {
                    feature
                        .get(key)
                        .is_none_or(|v| v.as_str().is_some_and(|s| s.is_empty() || valid_id(s)))
                })
                || !feature["points"].as_array().is_some_and(|points| {
                    !points.is_empty()
                        && points.iter().all(|point| {
                            point.as_array().is_some_and(|p| p.len() == 2)
                                && point[0]
                                    .as_f64()
                                    .is_some_and(|x| (0.0..=w as f64).contains(&x))
                                && point[1]
                                    .as_f64()
                                    .is_some_and(|y| (0.0..=h as f64).contains(&y))
                        })
                })
            {
                return false;
            }
        }
    }
    true
}

fn check_image(url: &str) -> Result<(), ApiError> {
    let invalid = || {
        ApiError::validation(
            "INVALID_ASSET",
            "底图损坏或类型不符，请选择 WebP、PNG 或 JPEG 图片。",
        )
    };
    let oversized = || {
        ApiError::validation(
            "ASSET_TOO_LARGE",
            "请压缩底图至 2 MiB 以内，宽高均不超过 4096 像素。",
        )
    };
    let (mime, encoded) = url.split_once(',').ok_or_else(invalid)?;
    let format = match mime {
        "data:image/webp;base64" => ImageFormat::WebP,
        "data:image/png;base64" => ImageFormat::Png,
        "data:image/jpeg;base64" => ImageFormat::Jpeg,
        _ => return Err(invalid()),
    };
    if encoded.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
        return Err(oversized());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(oversized());
    }
    if image::guess_format(&bytes).ok() != Some(format) {
        return Err(invalid());
    }
    // 不能信任 data URL 或地图声明的尺寸。先检查编码头，再完整解码以拒绝截断的图像。
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let decoder = reader.into_decoder().map_err(|_| invalid())?;
    let (w, h) = decoder.dimensions();
    if w > MAX_EDGE || h > MAX_EDGE {
        return Err(oversized());
    }
    DynamicImage::from_decoder(decoder).map_err(|_| invalid())?;
    Ok(())
}
