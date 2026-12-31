/**
 * crypto.randomUUID polyfill(纯副作用模块,在 main.tsx 顶部引入一次)。
 *
 * 背景:randomUUID 是 secure-context only API——只有 https 或 localhost 才暴露。
 * 局域网 http://<ip>:8188 打开页面时 window.crypto 存在,但 randomUUID 为
 * undefined,点「合成」提交工作流即抛 "crypto.randomUUID is not a function"。
 *
 * crypto.getRandomValues 不受 secure context 限制,用它拼一个标准 v4 UUID。
 */
if (typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function') {
  const polyfill = (): string => {
    const b = crypto.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 0x0f) | 0x40 // version 4
    b[8] = (b[8] & 0x3f) | 0x80 // RFC 4122 variant
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  }
  crypto.randomUUID = polyfill as Crypto['randomUUID']
}
