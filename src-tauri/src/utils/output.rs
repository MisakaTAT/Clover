pub struct TextOutputBuffer {
    pending: String,
    chunk_bytes: usize,
    remaining: usize,
    truncated: bool,
    truncation_notice: &'static str,
}

impl TextOutputBuffer {
    pub fn new(chunk_bytes: usize, max_total_bytes: usize, truncation_notice: &'static str) -> Self {
        Self {
            pending: String::new(),
            chunk_bytes,
            remaining: max_total_bytes,
            truncated: false,
            truncation_notice,
        }
    }

    pub fn push(&mut self, text: &str) -> Vec<String> {
        if self.truncated {
            return Vec::new();
        }
        let accepted = text.floor_char_boundary(self.remaining);
        self.truncated = self.remaining == 0 || accepted < text.len();
        self.remaining -= accepted;
        self.pending.push_str(&text[..accepted]);

        let mut out = Vec::new();
        let mut tail = self.pending.as_str();
        while tail.len() >= self.chunk_bytes {
            let take = tail.floor_char_boundary(self.chunk_bytes);
            if take == 0 {
                break;
            }
            out.push(tail[..take].to_owned());
            tail = &tail[take..];
        }
        self.pending.drain(..self.pending.len() - tail.len());
        if self.truncated {
            out.extend(self.finish());
            out.push(self.truncation_notice.into());
        }
        out
    }

    pub fn finish(&mut self) -> Vec<String> {
        if self.pending.is_empty() {
            Vec::new()
        } else {
            vec![std::mem::take(&mut self.pending)]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunks_at_multibyte_boundaries() {
        let mut buffer = TextOutputBuffer::new(8, 32, "");
        assert_eq!(buffer.push("中文中文中文"), ["中文", "中文"]);
        assert_eq!(buffer.finish(), ["中文"]);
        assert!(buffer.finish().is_empty());
    }

    #[test]
    fn truncates_multibyte_text_once_across_flushes() {
        let mut buffer = TextOutputBuffer::new(4, 8, "[truncated]");
        assert!(buffer.push("abc").is_empty());
        assert_eq!(buffer.finish(), ["abc"]);
        assert_eq!(buffer.push("中文"), ["中", "[truncated]"]);
        assert!(buffer.push("more").is_empty());
        assert!(buffer.finish().is_empty());
    }

    #[test]
    fn exact_limit_does_not_warn_until_more_data_arrives() {
        let mut buffer = TextOutputBuffer::new(4, 6, "[truncated]");
        assert_eq!(buffer.push("abcdef"), ["abcd"]);
        assert_eq!(buffer.push("g"), ["ef", "[truncated]"]);
    }
}
