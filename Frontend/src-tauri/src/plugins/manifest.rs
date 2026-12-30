use crate::error::ApiError;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashSet;

pub(super) const OFFICIAL_PREFIX: &str = "storyweave.";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    api_version: u32,
    pub(super) id: String,
    name: String,
    pub(super) version: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    description: Option<String>,
    pub(super) kind: Kind,
    pub(super) commands: Vec<Command>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Kind {
    Pipeline,
    Javascript,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Command {
    pub(super) id: String,
    title: String,
    pub(super) scopes: Vec<Scope>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) prompt: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    steps: Option<Vec<Step>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Scope {
    Selection,
    Chapter,
}

impl Scope {
    pub(super) fn parse(scope: &str) -> Option<Self> {
        match scope {
            "selection" => Some(Self::Selection),
            "chapter" => Some(Self::Chapter),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Step {
    module: Module,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Module {
    TrimLineEnds,
    CollapseBlankLines,
    ChinesePunctuation,
    WordFrequency,
}

// 省略的字段与 JSON null 不同：如果提交了该键，值必须符合字段类型。
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

pub(super) fn invalid_manifest(message: &str) -> ApiError {
    ApiError::validation("PLUGIN_MANIFEST", message)
}

pub(super) fn reserved_id() -> ApiError {
    ApiError::validation(
        "PLUGIN_RESERVED_ID",
        "storyweave. 开头的标识保留给内置插件。",
    )
}

impl Manifest {
    pub(super) fn parse_imported(bytes: &[u8]) -> Result<Self, ApiError> {
        let manifest: Self = serde_json::from_slice(bytes)
            .map_err(|_| invalid_manifest("manifest.json 不符合插件清单格式。"))?;
        manifest.validate()?;
        if manifest.id.starts_with(OFFICIAL_PREFIX) {
            return Err(reserved_id());
        }
        Ok(manifest)
    }

    fn validate(&self) -> Result<(), ApiError> {
        if self.api_version != 1 {
            return Err(invalid_manifest("插件清单只支持 apiVersion 1。"));
        }
        if !valid_id(&self.id)
            || !label(&self.name, 120)
            || !valid_version(&self.version)
            || self.description.as_ref().is_some_and(|s| !label(s, 600))
            || !(1..=16).contains(&self.commands.len())
        {
            return Err(invalid_manifest(
                "插件清单必须声明有效的标识、名称、版本与命令。",
            ));
        }
        let mut ids = HashSet::new();
        for command in &self.commands {
            if !valid_id(&command.id)
                || !ids.insert(&command.id)
                || !label(&command.title, 120)
                || command.scopes.is_empty()
                || command.scopes.iter().collect::<HashSet<_>>().len() != command.scopes.len()
                || command.prompt.as_ref().is_some_and(|p| !label(p, 120))
            {
                return Err(invalid_manifest(
                    "插件命令必须有唯一标识、标题与有效范围；提示语不能留空。",
                ));
            }
            match (self.kind, &command.steps) {
                (Kind::Pipeline, Some(steps)) if (1..=16).contains(&steps.len()) => {
                    for (index, step) in steps.iter().enumerate() {
                        if step.module == Module::WordFrequency
                            && (index + 1 != steps.len() || command.prompt.is_none())
                        {
                            return Err(invalid_manifest(
                                "词频检查只能是最后一步，并须声明输入提示。",
                            ));
                        }
                    }
                }
                (Kind::Javascript, None) => {}
                (Kind::Javascript, _) => {
                    return Err(invalid_manifest("JavaScript 插件命令不能声明步骤。"))
                }
                (Kind::Pipeline, _) => {
                    return Err(invalid_manifest("管道插件命令必须声明 1 至 16 个步骤。"))
                }
            }
        }
        Ok(())
    }
}

fn valid_id(id: &str) -> bool {
    let alphanumeric = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    id.len() <= 80
        && id.as_bytes().first().copied().is_some_and(alphanumeric)
        && id
            .bytes()
            .all(|b| alphanumeric(b) || matches!(b, b'.' | b'_' | b'-'))
}

fn valid_version(version: &str) -> bool {
    let mut pieces = version.split('.');
    (0..3).all(|_| {
        pieces
            .next()
            .is_some_and(|p| (1..=9).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
    }) && pieces.next().is_none()
}

fn label(text: &str, max: usize) -> bool {
    !text.trim().is_empty() && text.len() <= max && !text.bytes().any(|b| b.is_ascii_control())
}

pub(super) fn read_official() -> Result<Vec<Manifest>, ApiError> {
    // src-tauri/src/plugins → Frontend/src/plugins，桌面与 web 使用同一份清单。
    let json = include_str!("../../../src/plugins/official.json");
    let manifests: Vec<Manifest> = serde_json::from_str(json).map_err(|_| ApiError::storage())?;
    let mut ids = HashSet::new();
    for manifest in &manifests {
        if manifest.validate().is_err()
            || !manifest.id.starts_with(OFFICIAL_PREFIX)
            || !ids.insert(&manifest.id)
            || manifest.kind != Kind::Pipeline
        {
            return Err(ApiError::storage());
        }
    }
    Ok(manifests)
}
