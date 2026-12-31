import { z } from 'zod'

// Disable Zod v4's `new Function` JIT probe so strict Tauri CSP (`script-src 'self'`) never logs a blocked eval violation.
z.config({ jitless: true })

export { z }
