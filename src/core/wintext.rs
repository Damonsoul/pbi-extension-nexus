//! Windows 子进程文本解码：PowerShell / cmd 的输出在中文系统上可能是
//! UTF-8、UTF-16LE（-EncodedCommand 或原生 Write-Output）或 GBK/ANSI。
//!
//! 直接 `String::from_utf8_lossy` 会把 GBK 中文变成一串 `锟斤拷`，导致错误提示
//! 完全不可读。这里按「UTF-8 严格 → BOM → UTF-16LE 启发式 → GB18030」顺序解码。

/// 解码子进程原始输出字节为字符串。
pub fn decode(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    // 1) 严格 UTF-8（绝大多数情况，包括已设 OutputEncoding=UTF8 的脚本）
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.trim_start_matches('\u{feff}').to_string();
    }
    // 2) 显式 BOM
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return decode_utf16(&bytes[2..], true);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return decode_utf16(&bytes[2..], false);
    }
    // 3) 无 BOM 的 UTF-16LE 启发式：ASCII 文本在 UTF-16LE 下呈 `X\0` 交替，
    //    因此偶数位大量 0 字节即为 UTF-16LE。
    if bytes.len() >= 4 && looks_like_utf16le(bytes) {
        return decode_utf16(bytes, true);
    }
    // 4) 中文 Windows 默认 ANSI 代码页（GBK 是 GB18030 子集）
    let (cow, _, _) = encoding_rs::GBK.decode(bytes);
    cow.trim_start_matches('\u{feff}').to_string()
}

fn decode_utf16(bytes: &[u8], little_endian: bool) -> String {
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| {
            if little_endian {
                u16::from_le_bytes([pair[0], pair[1]])
            } else {
                u16::from_be_bytes([pair[0], pair[1]])
            }
        })
        .collect();
    String::from_utf16_lossy(&units)
        .trim_start_matches('\u{feff}')
        .to_string()
}

fn looks_like_utf16le(bytes: &[u8]) -> bool {
    let sample = bytes.len().min(1024) / 2 * 2;
    if sample == 0 {
        return false;
    }
    let zeros_at_odd = (1..sample).step_by(2).filter(|&i| bytes[i] == 0).count();
    // 超过 30% 的奇数位为 0，基本可判定 UTF-16LE（纯中文文本也会满足，因为
    // 汉字在 UTF-16LE 中的高字节常为 0x4E~0x9F 非 0，但控制/ASCII 部分仍多 0）。
    zeros_at_odd * 10 >= (sample / 2) * 3
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_plain_utf8() {
        assert_eq!(decode("连接失败".as_bytes()), "连接失败");
        assert_eq!(decode(b""), "");
        // BOM 应被剥掉
        let mut with_bom = vec![0xEF, 0xBB, 0xBF];
        with_bom.extend_from_slice("ok".as_bytes());
        assert_eq!(decode(&with_bom), "ok");
    }

    #[test]
    fn decodes_gbk_chinese_instead_of_mojibake() {
        // "连接超时" 的 GBK 编码
        let gbk: Vec<u8> = vec![0xC1, 0xAC, 0xBD, 0xD3, 0xB3, 0xAC, 0xCA, 0xB1];
        let out = decode(&gbk);
        assert_eq!(out, "连接超时");
        assert!(!out.contains('\u{FFFD}'));
    }

    #[test]
    fn decodes_utf16le_with_and_without_bom() {
        let text = "端口 62144 已连接";
        let mut le: Vec<u8> = text.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        // 无 BOM 走启发式
        assert_eq!(decode(&le), text);
        // 带 BOM
        let mut with_bom = vec![0xFF, 0xFE];
        with_bom.append(&mut le);
        assert_eq!(decode(&with_bom), text);
    }

    #[test]
    fn utf16_heuristic_rejects_normal_utf8_like_bytes() {
        // 正常 ASCII 不应被误判为 UTF-16LE
        assert!(!looks_like_utf16le(b"hello world"));
        assert!(looks_like_utf16le(b"h\0e\0l\0l\0o\0"));
    }
}
