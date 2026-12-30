//! 文本插件的同步 QuickJS 运行时。不注册模块加载器、宿主函数或异步任务执行器。

use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use rquickjs::{object::Filter, Atom, Context, Ctx, Object, Runtime, String as JsString, Value};
use serde::Serialize;

use crate::error::ApiError;

const MAX_TEXT_BYTES: usize = 512 * 1024;
const MAX_SCRIPT_BYTES: usize = 128 * 1024;
const MAX_PARAMETER_BYTES: usize = 1024;
const MAX_MEMORY_BYTES: usize = 16 * 1024 * 1024;
const MAX_STACK_BYTES: usize = 256 * 1024;
const TIME_LIMIT: Duration = Duration::from_millis(250);
const MAX_CONCURRENT_RUNS: usize = 2;
static ACTIVE_RUNS: AtomicUsize = AtomicUsize::new(0);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    pub kind: &'static str,
    pub text: String,
}

/// 在独立的运行环境中调用全局 `run({text, scope, options: {value}})`。
pub fn run(script: &str, text: &str, scope: &str, value: &str) -> Result<RunResult, ApiError> {
    run_with_slots(&ACTIVE_RUNS, script, text, scope, value)
}

fn run_with_slots(
    active: &AtomicUsize,
    script: &str,
    text: &str,
    scope: &str,
    value: &str,
) -> Result<RunResult, ApiError> {
    if script.len() > MAX_SCRIPT_BYTES {
        return Err(ApiError::validation(
            "SCRIPT_TOO_LARGE",
            "插件脚本不能超过 128 KiB。",
        ));
    }
    if text.len() > MAX_TEXT_BYTES {
        return Err(ApiError::validation(
            "INPUT_TOO_LARGE",
            "交给插件的文本不能超过 512 KiB。",
        ));
    }
    if value.len() > MAX_PARAMETER_BYTES || scope.len() > MAX_PARAMETER_BYTES {
        return Err(ApiError::validation(
            "PARAMETER_TOO_LARGE",
            "插件的单个参数不能超过 1024 字节。",
        ));
    }

    let _slot = RunSlot::acquire(active)?;
    let deadline = Instant::now() + TIME_LIMIT;
    let result = execute(script, text, scope, value, deadline);
    // 检查未触发中断回调的阶段，包括字符串转换和运行环境清理。
    if Instant::now() >= deadline {
        return Err(runtime_error("TIMEOUT", "插件运行超时。"));
    }
    result
}

struct RunSlot<'a>(&'a AtomicUsize);

impl<'a> RunSlot<'a> {
    fn acquire(active: &'a AtomicUsize) -> Result<Self, ApiError> {
        active
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |count| {
                (count < MAX_CONCURRENT_RUNS).then_some(count + 1)
            })
            .map(|_| Self(active))
            .map_err(|_| runtime_error("BUSY", "已有插件正在运行，请稍后重试。"))
    }
}

impl Drop for RunSlot<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

fn execute(
    script: &str,
    text: &str,
    scope: &str,
    value: &str,
    deadline: Instant,
) -> Result<RunResult, ApiError> {
    let runtime = Runtime::new().map_err(|_| engine_unavailable())?;
    runtime.set_memory_limit(MAX_MEMORY_BYTES);
    runtime.set_max_stack_size(MAX_STACK_BYTES);
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
    let context = Context::full(&runtime).map_err(|_| engine_unavailable())?;
    context.with(|ctx| {
        let globals = ctx.globals();
        // 不向脚本提供共享内存或可能阻塞的原子操作。
        globals
            .remove("SharedArrayBuffer")
            .map_err(|_| engine_unavailable())?;
        globals
            .remove("Atomics")
            .map_err(|_| engine_unavailable())?;

        // 在脚本能更改原型前建立参数对象；数据绝不拼进待执行源码。
        let args = make_args(&ctx, text, scope, value).map_err(|_| engine_unavailable())?;
        ctx.eval::<(), _>(script).map_err(|_| execution_failed())?;
        let entry: Value = globals.get("run").map_err(|_| execution_failed())?;
        let entry = entry
            .into_function()
            .ok_or_else(|| runtime_error("MISSING_RUN", "插件必须定义全局函数 run。"))?;
        let result: Value = entry.call((args,)).map_err(|_| execution_failed())?;
        decode_result(&ctx, result)
    })
}

fn make_args<'js>(
    ctx: &Ctx<'js>,
    text: &str,
    scope: &str,
    value: &str,
) -> rquickjs::Result<Object<'js>> {
    let options = Object::new(ctx.clone())?;
    options.set("value", value)?;
    let args = Object::new(ctx.clone())?;
    args.set("text", text)?;
    args.set("scope", scope)?;
    args.set("options", options)?;
    Ok(args)
}

fn decode_result<'js>(ctx: &Ctx<'js>, result: Value<'js>) -> Result<RunResult, ApiError> {
    if result.is_promise() {
        return Err(runtime_error(
            "ASYNC_RESULT",
            "插件必须同步返回结果，不能返回 Promise。",
        ));
    }
    if result.is_proxy() || result.is_array() || result.is_function() {
        return Err(invalid_result());
    }
    let result = result.into_object().ok_or_else(invalid_result)?;

    let kind_key = Atom::from_str(ctx.clone(), "kind").map_err(|_| execution_failed())?;
    let text_key = Atom::from_str(ctx.clone(), "text").map_err(|_| execution_failed())?;
    let mut keys = result.own_keys::<Atom>(Filter::new().string().symbol());
    let first = keys.next().transpose().map_err(|_| execution_failed())?;
    let second = keys.next().transpose().map_err(|_| execution_failed())?;
    let exactly_kind_and_text = matches!(
        (first, second),
        (Some(a), Some(b)) if (a == kind_key && b == text_key) || (a == text_key && b == kind_key)
    ) && keys.next().is_none();
    if !exactly_kind_and_text {
        return Err(invalid_result());
    }

    // 属性读取可执行 JS（例如 getter），沿用整个运行过程的中断期限。
    let kind: Value = result.get(kind_key).map_err(|_| execution_failed())?;
    let replace = JsString::from_str(ctx.clone(), "replace").map_err(|_| execution_failed())?;
    let report = JsString::from_str(ctx.clone(), "report").map_err(|_| execution_failed())?;
    let kind = if kind.strict_eq(replace.as_value()) {
        "replace"
    } else if kind.strict_eq(report.as_value()) {
        "report"
    } else {
        return Err(invalid_result());
    };

    // 只接受原始字符串，不触发 String()、toJSON 或任意 JS 序列化。
    let text: Value = result.get(text_key).map_err(|_| execution_failed())?;
    let text = text.into_string().ok_or_else(invalid_result)?;
    let text = text.to_cstring().map_err(|_| execution_failed())?;
    if text.len() > MAX_TEXT_BYTES {
        return Err(runtime_error(
            "OUTPUT_TOO_LARGE",
            "插件返回的文本不能超过 512 KiB。",
        ));
    }
    let text = text
        .validate()
        .map_err(|_| invalid_result())?
        .as_str()
        .to_owned();
    Ok(RunResult { kind, text })
}

fn runtime_error(reason: &'static str, message: &'static str) -> ApiError {
    ApiError {
        code: "PLUGIN_RUNTIME_ERROR",
        reason: Some(reason),
        message: message.into(),
    }
}

fn engine_unavailable() -> ApiError {
    runtime_error("UNAVAILABLE", "插件运行环境无法启动，请重试。")
}

fn execution_failed() -> ApiError {
    // 不读取、不格式化脚本异常，避免把正文、脚本或堆栈带回应用。
    runtime_error("EXECUTION_FAILED", "插件无法运行。请检查脚本或减少处理量。")
}

fn invalid_result() -> ApiError {
    runtime_error(
        "INVALID_RESULT",
        "插件须返回 kind 为 replace 或 report、text 为有效文本的对象。",
    )
}

#[cfg(test)]
#[path = "runtime_tests.rs"]
mod tests;
