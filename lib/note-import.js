import { t } from './i18n.js'
import { importPageMarkdown, importPageText } from './notebooks.js'

export const noteFileTypes = '.pdf,.md,.markdown,.txt,application/pdf,text/markdown,text/plain'
const MiB = 1024 * 1024

function fileKind(file) {
  const ext = /\.([^.]+)$/.exec(file.name)?.[1]
  const format = (ext ?? file.type.split(';')[0]).toLowerCase()
  if (format === 'pdf' || format === 'application/pdf') return 'pdf'
  if (format === 'txt' || format === 'text/plain') return 'text'
  if (['md', 'markdown', 'text/markdown'].includes(format)) return 'markdown'
  throw new Error(t('请选择 PDF、Markdown 或 TXT 文件。'))
}

// Prefer UTF-8, honor the UTF-16 byte order marks written by Windows editors,
// and accept legacy Chinese text only when the bytes aren't valid UTF-8.
export function decodeNoteText(bytes) {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null
  const encodings = utf16 ? [utf16] : ['utf-8', 'gb18030']
  for (const encoding of encodings) {
    let text
    try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes) }
    catch { continue }
    if (!text.includes('\0')) return text
    break
  }
  throw new Error(t('无法读取文本，请另存为 UTF-8 后再导入。'))
}

// Stage every page before editing the library. A failed or canceled file must
// not leave a partial PDF or a prefix of a batch in the user's notebook.
export async function prepareImport(files, { readPdf, signal, progress, fromUrl } = {}) {
  const kinds = files.map(file => {
    const kind = fileKind(file)
    if (kind !== 'pdf' && file.size > 2 * MiB) throw new Error(t('请导入 2 MiB 以内的 Markdown 或 TXT 文件。'))
    if (kind === 'pdf' && file.size > 36 * MiB) throw new Error(t('请导入 36 MiB 以内的 PDF。'))
    return kind
  })
  const pages = []
  let bytes = 0
  const append = page => {
    bytes += new Blob([JSON.stringify(page)]).size
    if (bytes > 70 * MiB) throw new Error(t('导入内容超过 70 MiB，请分批导入或拆分 PDF。'))
    pages.push(page)
  }
  for (const [index, file] of files.entries()) {
    signal?.throwIfAborted()
    const title = file.name.replace(/\.[^.]+$/, '') || t('导入笔记')
    const report = (page, total) => progress?.(index + 1, files.length, page, total)
    report()
    try {
      if (kinds[index] === 'pdf') {
        const parts = await readPdf(file, report, signal)
        const collectionId = crypto.randomUUID()
        for (const part of parts) {
          append({
            id: crypto.randomUUID(), parentId: null, title: title + ' · ' + part.pageNumber,
            tags: [], blocks: [], strokes: [], width: part.width, height: part.height,
            background: { ...part, collectionId, source: { title: file.name, page: part.pageNumber, url: fromUrl } },
          })
        }
      } else {
        const bytes = new Uint8Array(await file.arrayBuffer())
        signal?.throwIfAborted()
        const parse = kinds[index] === 'text' ? importPageText : importPageMarkdown
        append(parse(decodeNoteText(bytes), { id: crypto.randomUUID(), title }))
      }
    } catch (error) {
      signal?.throwIfAborted()
      const reason = error.name === 'InvalidPDFException' ? t('请检查 PDF 是否完整。')
        : error.name === 'PasswordException' ? t('请先移除 PDF 的密码保护。') : error.message
      throw new Error(t('无法导入「{0}」。{1}', file.name, reason), { cause: error })
    }
  }
  signal?.throwIfAborted()
  return pages
}
