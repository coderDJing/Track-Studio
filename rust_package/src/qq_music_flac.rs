use std::fs::{File, OpenOptions};
use std::io::{self, BufReader, Read, Write};

// Both paths are private staging files selected by the main process. The key
// belongs to this download grant and stays in memory for this operation.
#[napi]
pub async fn decrypt_qq_music_flac(input: String, output: String, key: String) -> napi::Result<bool> {
  napi::tokio::task::spawn_blocking(move || -> io::Result<bool> {
    let cipher = match qmc2_crypto::decrypt_factory(&key) {
      Ok(cipher) => cipher,
      Err(_) => return Ok(false),
    };
    let mut reader = BufReader::new(File::open(input)?);
    let mut writer = OpenOptions::new().create_new(true).write(true).open(output)?;
    let mut buffer = vec![0; 128 * 1024];
    let mut offset = 0;
    loop {
      let count = reader.read(&mut buffer)?;
      if count == 0 {
        return Ok(true);
      }
      let bytes = &mut buffer[..count];
      cipher.decrypt(offset, bytes);
      writer.write_all(bytes)?;
      offset += count;
    }
  })
  .await
  .map_err(|_| napi::Error::from_reason("QQ 音乐文件处理任务中断"))?
  .map_err(|e| napi::Error::from_reason(e.to_string()))
}
