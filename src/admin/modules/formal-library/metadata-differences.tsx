import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formalArtists, formalTitle, type DifferenceItem, type FormalDocument } from './api'
import { FormalDialog } from './shared'

const labels: Record<string, string> = {
  title: '名称', artists: '演唱署名', credits: '演唱人员', aliases: '别名', album: '发行名称', releaseId: '关联发行',
  releaseDate: '发行日期', referenceDurationMs: '曲目参考时长（毫秒）', kind: '版本类型', languages: '语言',
  timelineDurationMs: '版本时间轴（毫秒）', durationMs: '实际媒体时长（毫秒）', lyrics: '歌词资料', lyricsAsset: '歌词文件',
  cover: '封面', workId: '关联作品', tagIds: '关联标签', externalIds: '外部标识', parentId: '上级关联',
}

function formatValue(value: unknown): string {
  if (value == null || value === '') return '未填写'
  if (Array.isArray(value)) return value.length ? value.map(formatValue).join('、') : '未填写'
  if (typeof value === 'object') return JSON.stringify(value, null, 2)
  return String(value)
}

function incoming(json: string) {
  try {
    const value: unknown = JSON.parse(json)
    return value === null ? '清空' : formatValue(value)
  } catch { return json || '未填写' }
}

export function FormalMetadataDifferences({ document, items, onClose, onEdit }: {
  document: FormalDocument; items: DifferenceItem[]; onClose: () => void; onEdit: () => void;
}) {
  const shared = items.filter(item => item.source_key.startsWith('SHARED:')).length
  return <FormalDialog title="待核对的资料差异" description={formalTitle(document) + ' · ' + formalArtists(document)} visibleDescription className="sm:max-w-[740px]" onClose={onClose} outside>
    {items.length ? (
      <>
        <Badge variant="secondary">{items.length} 项待核对</Badge>
        <div className="overflow-hidden rounded-lg border border-border" role="region" tabIndex={0} aria-label="资料字段差异对照">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="bg-muted">
              <tr><th scope="col" className="w-1/4 p-2">资料字段</th><th scope="col" className="p-2">本机当前值</th><th scope="col" className="p-2">{!shared ? '其他来源的新值' : shared === items.length ? '共享资料的新值' : '来源提供的新值'}</th></tr>
            </thead>
            <tbody>
              {items.map(item => {
                const field = item.field_name
                const local = field === 'parentId' ? document.parentId : document.fields[field]
                return <tr className="border-t border-border align-top" key={JSON.stringify([field, item.source_key])}>
                  <th scope="row" className="p-2 wrap-anywhere">{Object.hasOwn(labels, field) ? labels[field] : field}</th>
                  <td className="p-2 wrap-anywhere whitespace-pre-wrap">{document.states[field]?.status === 'CLEARED' ? '已清空' : formatValue(local)}</td>
                  <td className="bg-secondary/60 p-2 wrap-anywhere whitespace-pre-wrap">
                    {incoming(item.incoming_json)}
                    {shared > 0 && shared < items.length && <small className="mt-1 block text-muted-foreground">{item.source_key.startsWith('SHARED:') ? '共享资料' : '其他来源'}</small>}
                  </td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted-foreground">已保留本机当前值。可前往订正资料确认采用的内容。</p>
      </>
    ) : <p className="py-8 text-center text-sm text-muted-foreground">当前没有待核对的资料差异</p>}
    <footer className="flex flex-wrap justify-end gap-2">
      <Button variant="outline" onClick={onClose}>关闭</Button>
      <Button onClick={onEdit}>订正正式资料</Button>
    </footer>
  </FormalDialog>
}
