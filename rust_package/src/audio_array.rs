use napi::{bindgen_prelude::ToNapiValue, sys, Env, Result, TypedArrayType};

// napi 2.16 的 TypedArray 在 Electron 拒绝外部 ArrayBuffer 后会复制数据，
// 但仍将原始分配标记为由 VM 释放。直接分配 JS 缓冲区，Rust 始终持有并释放 Vec。
pub struct AudioArray<T>(pub Vec<T>);

trait Sample: bytemuck::Pod {
  const ARRAY_TYPE: TypedArrayType;
}

impl Sample for i16 {
  const ARRAY_TYPE: TypedArrayType = TypedArrayType::Int16;
}

impl Sample for f32 {
  const ARRAY_TYPE: TypedArrayType = TypedArrayType::Float32;
}

impl Sample for f64 {
  const ARRAY_TYPE: TypedArrayType = TypedArrayType::Float64;
}

impl<T: Sample> ToNapiValue for AudioArray<T> {
  unsafe fn to_napi_value(env: sys::napi_env, value: Self) -> Result<sys::napi_value> {
    // SAFETY: napi-rs 在 JS 线程上用当前有效的 env 调用 ToNapiValue，包括异步结果。
    let js = unsafe { Env::from_raw(env) };
    let bytes = bytemuck::cast_slice(&value.0);
    let mut buffer = js.create_arraybuffer(bytes.len())?;
    buffer.as_mut().copy_from_slice(bytes);
    let array = buffer
      .into_raw()
      .into_typedarray(T::ARRAY_TYPE, value.0.len(), 0)?;
    // SAFETY: array 由同一 env 创建，底层数据完全归 JS 所有。
    unsafe { ToNapiValue::to_napi_value(env, array) }
  }
}
