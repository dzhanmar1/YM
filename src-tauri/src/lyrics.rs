use anyhow::Result;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricLine {
    pub time_ms: u32,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncedLyrics {
    pub is_synced: bool,
    pub lines: Vec<LyricLine>,
    pub raw_text: String,
}

fn strip_inline_word_timestamps(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        if chars[i] == '<' {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == '>') {
                let inner: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                if parse_timestamp(&inner).is_some() {
                    i += rel_end + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }

    out
}

fn clean_lyric_text(raw: &str) -> String {
    let without_tags = strip_inline_word_timestamps(raw);
    let cleaned = without_tags
        .replace(['\u{FEFF}', '\u{200B}', '\u{200C}', '\u{200D}', '\u{2060}'], "")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&#039;", "'")
        .replace("&quot;", "\"")
        .replace("&#34;", "\"")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ");

    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_metadata_tag_line(trimmed: &str) -> bool {
    if !(trimmed.starts_with('[') && trimmed.ends_with(']')) {
        return false;
    }
    let inner = &trimmed[1..trimmed.len() - 1];
    if let Some((key, _)) = inner.split_once(':') {
        let k = key.trim().to_ascii_lowercase();
        matches!(
            k.as_str(),
            "ar" | "ti" | "al" | "au" | "by" | "length" | "offset" | "re" | "ve" | "id"
        )
    } else {
        false
    }
}

/// Parses an LRC formatted string into structured LyricLine elements
pub fn parse_lrc(lrc_content: &str) -> SyncedLyrics {
    let normalized = lrc_content.trim_start_matches('\u{FEFF}').replace("\r\n", "\n");
    let mut offset_ms: i64 = 0;

    for raw_line in normalized.lines() {
        let trimmed = raw_line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            let inner = &trimmed[1..trimmed.len() - 1];
            if let Some((key, val)) = inner.split_once(':') {
                if key.trim().eq_ignore_ascii_case("offset") {
                    if let Ok(parsed) = val.trim().parse::<i64>() {
                        offset_ms = parsed;
                    }
                }
            }
        }
    }

    let mut lines = Vec::new();
    let mut raw_lines = Vec::new();

    for raw_line in normalized.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || is_metadata_tag_line(trimmed) {
            continue;
        }

        let mut cursor = trimmed;
        let mut timestamps = Vec::new();

        while cursor.starts_with('[') {
            if let Some(bracket_end) = cursor.find(']') {
                let tag = &cursor[1..bracket_end];
                if let Some(time_ms) = parse_timestamp(tag) {
                    let adjusted = (time_ms as i64 - offset_ms).max(0) as u32;
                    timestamps.push(adjusted);
                    cursor = cursor[bracket_end + 1..].trim();
                    continue;
                }
            }
            break;
        }

        let cleaned_text = clean_lyric_text(cursor);
        if cleaned_text.is_empty() {
            continue;
        }

        if !timestamps.is_empty() {
            raw_lines.push(cleaned_text.clone());
            for time_ms in timestamps {
                lines.push(LyricLine {
                    time_ms,
                    text: cleaned_text.clone(),
                });
            }
        } else {
            raw_lines.push(cleaned_text);
        }
    }

    lines.sort_by_key(|l| l.time_ms);

    let is_synced = !lines.is_empty();
    let final_lines = if is_synced {
        lines
    } else {
        raw_lines
            .iter()
            .map(|text| LyricLine {
                time_ms: 0,
                text: text.clone(),
            })
            .collect()
    };

    let raw_text = if is_synced {
        final_lines
            .iter()
            .map(|l| l.text.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        raw_lines.join("\n")
    };

    SyncedLyrics {
        is_synced,
        lines: final_lines,
        raw_text,
    }
}

fn parse_timestamp(tag: &str) -> Option<u32> {
    let trimmed = tag.trim();
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.len() < 2 || parts.len() > 3 {
        return None;
    }

    let minutes: u32 = parts[0].parse().ok()?;

    let (seconds, ms) = if parts.len() == 3 {
        let sec: u32 = parts[1].parse().ok()?;
        let fraction = parts[2];
        let ms_val = parse_fraction_ms(fraction)?;
        (sec, ms_val)
    } else {
        let sec_part = parts[1];
        if let Some(dot_idx) = sec_part.find('.') {
            let sec: u32 = sec_part[..dot_idx].parse().ok()?;
            let ms_val = parse_fraction_ms(&sec_part[dot_idx + 1..])?;
            (sec, ms_val)
        } else {
            let sec: u32 = sec_part.parse().ok()?;
            (sec, 0)
        }
    };

    if seconds >= 60 {
        return None;
    }

    Some(minutes * 60_000 + seconds * 1_000 + ms)
}

fn parse_fraction_ms(fraction: &str) -> Option<u32> {
    if fraction.is_empty() {
        return Some(0);
    }
    match fraction.len() {
        1 => Some(fraction.parse::<u32>().ok()? * 100),
        2 => Some(fraction.parse::<u32>().ok()? * 10),
        3 => fraction.parse::<u32>().ok(),
        _ => fraction[..3].parse::<u32>().ok(),
    }
}

/// Fetch lyrics for a track given its download info from Yandex
pub async fn fetch_and_parse_lyrics(client: &reqwest::Client, download_url: &str) -> Result<SyncedLyrics> {
    let resp = client.get(download_url).send().await?;
    let body = resp.text().await?;
    Ok(parse_lrc(&body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_lrc_lines() {
        let lrc = r#"
[ti:Test Song]
[ar:Test Artist]
[00:04.50]Line 1
[00:12.80]Line 2
[01:05.123]Line 3
"#;
        let parsed = parse_lrc(lrc);
        assert!(parsed.is_synced);
        assert_eq!(parsed.lines.len(), 3);
        assert_eq!(parsed.lines[0].time_ms, 4500);
        assert_eq!(parsed.lines[0].text, "Line 1");
        assert_eq!(parsed.lines[1].time_ms, 12800);
        assert_eq!(parsed.lines[2].time_ms, 65123);
    }

    #[test]
    fn test_parse_plain_lyrics_without_fake_timestamps() {
        let plain = "First line\n\nSecond line\nThird line";
        let parsed = parse_lrc(plain);
        assert!(!parsed.is_synced);
        assert_eq!(parsed.lines.len(), 3);
        assert_eq!(parsed.lines[0].time_ms, 0);
        assert_eq!(parsed.lines[1].time_ms, 0);
        assert_eq!(parsed.lines[2].text, "Third line");
    }

    #[test]
    fn test_parse_lrc_multi_tags_offset_and_cleanup() {
        let lrc = "\u{FEFF}[offset:500]\n[length:03:20]\n[00:05.00][00:25.00]<00:05.10>Hello &apos;World&apos;\n[00:10.00]\n";
        let parsed = parse_lrc(lrc);
        assert!(parsed.is_synced);
        assert_eq!(parsed.lines.len(), 2);
        assert_eq!(parsed.lines[0].time_ms, 4500);
        assert_eq!(parsed.lines[0].text, "Hello 'World'");
        assert_eq!(parsed.lines[1].time_ms, 24500);
        assert_eq!(parsed.lines[1].text, "Hello 'World'");
    }
}
