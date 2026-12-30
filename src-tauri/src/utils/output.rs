pub struct TextOutputBuffer {
    pending: String,
    chunk_bytes: usize,
}

impl TextOutputBuffer {
    pub fn new(chunk_bytes: usize) -> Self {
        Self {
            pending: String::new(),
            chunk_bytes,
        }
    }

    pub fn push(&mut self, text: &str) -> Vec<String> {
        self.pending.push_str(text);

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
        let mut buffer = TextOutputBuffer::new(8);
        assert_eq!(buffer.push("中文中文中文"), ["中文", "中文"]);
        assert_eq!(buffer.finish(), ["中文"]);
        assert!(buffer.finish().is_empty());
    }

    #[test]
    fn continues_streaming_after_two_mib_across_flushes() {
        let mut buffer = TextOutputBuffer::new(8192);
        let chunk = "x".repeat(8192);
        for _ in 0..256 {
            assert_eq!(buffer.push(&chunk), [chunk.as_str()]);
            assert!(buffer.push("短行").is_empty());
            assert_eq!(buffer.finish(), ["短行"]);
        }
        assert_eq!(buffer.push(&chunk), [chunk.as_str()]);
        assert!(buffer.push("still live").is_empty());
        assert_eq!(buffer.finish(), ["still live"]);
    }
}
