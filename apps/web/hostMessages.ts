import { defineMessages, type Locale } from '../../packages/ui/i18n'

const messages = defineMessages({
  'backup.empty_or_too_large':['ZIP 文件为空或超过大小限制。','The ZIP file is empty or too large.'],
  'backup.unpacked_too_large':['ZIP 解包内容超过大小限制或声明长度。','The extracted files exceed the size limit or the size listed in the ZIP.'],
  'backup.corrupted':['ZIP 内容损坏，长度或 CRC 校验不一致。','The ZIP is damaged. Its size or CRC check failed.'],
  'backup.export_too_large':['备份超过整库恢复的大小限制，请先使用本地快照。','The backup is too large to restore. Create a local snapshot instead.'],
  'backup.invalid_entry_count':['ZIP 文件数量不符。','The ZIP contains an unexpected number of files.'],
  'backup.disallowed_entry':['ZIP 包含不允许的路径、重复条目或加密文件。','The ZIP contains a disallowed path, a duplicate entry, or an encrypted file.'],
  'backup.missing_required_entries':['备份缺少清单或资源库。','The backup is missing its manifest or library.'],
  'backup.manifest_mismatch':['备份清单、应用标记或版本不匹配。','The backup manifest, app identifier, or version does not match.'],
  'backup.hash_mismatch':['清单中的文件长度或 SHA-256 不匹配。','A file size or SHA-256 checksum does not match the manifest.'],
  'backup.invalid_preferences':['偏好设置无效。','The preferences are invalid.'],
  'backup.counts_mismatch':['备份内各项计数与清单不符。','The backup counts do not match the manifest.'],
  'backup.unreadable':['无法读取备份，请检查 ZIP 格式、清单、偏好和数据库完整性。','Cannot read the backup. Check the ZIP format, manifest, preferences, and database integrity.'],
  'backup.no_preferences':['备份未包含偏好。','The backup does not include preferences.'],
  'bookmarks.empty_html':['请选择浏览器导出的书签 HTML。','Choose a bookmarks HTML file exported by your browser.'],
  'bookmarks.parse_timeout':['无法解析书签格式。','Cannot parse the bookmarks file.'],
  'bookmarks.none_found':['未找到浏览器书签。','No browser bookmarks found.'],
  'bookmarks.invalid_url':['需要有效的 HTTP 或 HTTPS 网址，且不能含登录信息。','Use a valid HTTP or HTTPS URL without login details.'],
  'bookmarks.duplicate_in_file':['文件内重复','Duplicate in this file'],
  'bookmarks.ambiguous_address':['多条旧记录使用同一地址','Multiple existing records share this URL'],
  'bookmarks.in_recycle_bin':['原地址仍在回收站','This URL is still in Trash'],
  'bookmarks.already_in_library':['资源库已有此地址','This URL is already in the library'],
  'purge.invalid_confirmation':['请核对永久删除的预览和确认。','Review and confirm the preview before deleting permanently.'],
  'purge.invalid_scope_or_retention':['请核对清理目标和保留天数。','Check the items to delete and the retention period.'],
  'snapshots.not_found':['找不到本地快照。','Local snapshot not found.'],
  'snapshots.integrity_failed':['快照完整性校验失败。','The snapshot failed its integrity check.'],
  'storage.unavailable':['无法验证或写入本地数据，请检查保护快照、磁盘空间和文件权限。','Cannot verify or write local data. Check the safety snapshot, disk space, and file permissions.'],
})

export function hostError(locale:Locale,code:unknown,fallback:string) {
  const text = messages(locale)
  return typeof code==='string' && Object.hasOwn(text,code) ? text[code as keyof typeof text] : fallback
}
