export function address(value:string) {
  const parts = /^https?:\/\/([^/?#]+)(.*)$/i.exec(value)
  if (!parts || /[@%]/.test(parts[1]) || /[\s\\\p{Cc}]/u.test(value)) return
  try {
    const parsed = new URL(value)
    if (parsed.username || parsed.password) return
    // Check the browser destination as well as the spelling before IDNA folding.
    let host = parsed.hostname
    if (/[^\x00-\x7F]/.test(parts[1])) {
      host = parts[1].replace(/:\d*$/,'').normalize('NFC')
      // The .NET 10 Uri authority folds mixed hosts only with an ASCII capital.
      // Map one code point at a time to avoid contextual mappings such as final sigma.
      if (/[A-Z]/.test(host)) host = host.replace(/./gu,c => c.toLowerCase())
    }
    // Compare UTF-8 bytes only. Do not decode separators or collapse dot segments.
    // Explicit hex ranges keep Unicode case folding from treating ſ and K as ASCII.
    const suffix = parts[2].replace(/[^\x00-\x7f]+|%[89a-fA-F][\da-fA-F]/gu,
      value => value.startsWith('%') ? value.toUpperCase() : encodeURIComponent(value))
    return {origin:parsed.origin,host,suffix:suffix.startsWith('/') ? suffix : '/'+suffix}
  } catch { return }
}

export function sameAddress(a:string,b:string) {
  const left = address(a), right = address(b)
  return !!left && !!right && left.origin === right.origin &&
    left.host === right.host && left.suffix === right.suffix
}

// Presentation only. Match complete UTF-8 characters in the Han blocks, not
// runs of escapes which might also contain delimiters or invisible characters.
export function displayRow({host,title,versions}:{host:string,title:string,versions?:{title:number,url:number}}) {
  const prefix = host.includes('%') && /^https?:\/\/[^/?#]*/i.exec(host)?.[0]
  if (!prefix) return {title,address:host}
  const suffix = host.slice(prefix.length)
  const readable = suffix.replace(/%(?:e[3-9f]|f0%[ab][\da-f])(?:%[89ab][\da-f]){2}/gi,bytes=>{
    const char = decodeURIComponent(bytes)
    return /\p{Unified_Ideograph}/u.test(char) ? char : bytes
  })
  // A default title is the hostname (without port) and the original suffix.
  if (readable!==suffix && versions?.title===1 && versions.url===1) {
    const name = address(host)?.host
    const stem = name + (suffix.startsWith('/') ? '' : '/')
    if (name && title===stem+suffix) title=stem+readable
  }
  return {title,address:prefix+readable}
}
