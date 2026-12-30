import { ShieldCheck } from "lucide-react"
import { SectionHead, Capsule } from "./pulse/marks"
import type { ResumePreview } from "./bridge"
import { WARN, QUIET } from "./workViewModel"

export function canExportResume(preview: ResumePreview | null, fresh: boolean, privacyAck: boolean, busy = false): boolean {
  return !!preview && fresh && preview.ready && preview.exportable_count > 0 && privacyAck && !busy
}

export function ResumePreviewPanel({ preview, fresh, busy, privacyAck, onPrivacyAck, onPreview, onExport }: {
  preview: ResumePreview | null
  fresh: boolean
  busy: boolean
  privacyAck: boolean
  onPrivacyAck: (checked: boolean) => void
  onPreview: () => void
  onExport: () => void
}) {
  const canExport = canExportResume(preview, fresh, privacyAck, busy)
  return (
    <div className="rounded-lg border border-[color:var(--line-1)] p-4 space-y-3" style={{ background: "var(--surface-1)" }}>
      <SectionHead icon={ShieldCheck} accent="var(--hand)" title="实际对外预览与单独确认导出"
        meta={preview && fresh ? `导出 ${preview.exportable_count} 条 · 排除 ${preview.excluded_count} 条` : "待生成最新预览"} />

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="action !py-1.5 !px-3 !text-xs" disabled={busy} onClick={onPreview}>
          {busy ? "处理中…" : "生成 / 刷新实际对外预览"}
        </button>
        <span className="text-xs text-pewter">预览与复核由本地 Blood 核心完成，预览文本即最终写入文件的文本。</span>
      </div>

      {!preview && (
        <p className="m-0 text-xs text-ash leading-6">尚未生成预览。点击「生成 / 刷新实际对外预览」后，系统逐条核对证据状态、数字出处与隐私风险，并在此展示将写入文件的实际对外内容。</p>
      )}

      {preview && !fresh && (
        <div className="rounded-md px-3 py-2 text-xs leading-6" style={{ background: "var(--surface-2)", color: WARN }}>
          草稿或依据已修改（或尚未完成首次预览），此前预览已失效，不会导出。请重新生成预览并重新确认隐私。
        </div>
      )}

      {preview && fresh && (
        <>
          {preview.header_issues.length > 0 && (
            <div className="rounded-md px-3 py-2 text-xs leading-6" style={{ background: "var(--surface-2)", color: WARN }}>
              <div className="font-semibold">标题/整体检查提示（未解决前不能导出）：</div>
              <ul className="m-0 pl-4">
                {preview.header_issues.map((h, i) => <li key={i}>{h}</li>)}
              </ul>
            </div>
          )}
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-halo">实际对外导出文本（UTF-8 无 BOM 纯文本，原样写入用户选择的路径）</div>
            <div data-export-preview-box="1" className="rounded-md border border-[color:var(--line-1)] p-3" style={{ background: "var(--surface-2)" }}>
              <pre data-resume-export="1" className="m-0 font-sans text-[13px] leading-7 text-bone whitespace-pre-wrap break-words">{preview.export_text}</pre>
            </div>
            {!preview.ready && (
              <p className="m-0 text-xs leading-6" style={{ color: WARN }}>
                当前预览不能导出：需至少 1 条已核对通过且符合隐私边界的条目，且标题不含隐私提示（导出按钮已禁用，不会创建空文件）。
              </p>
            )}
          </div>

          {preview.excluded_count > 0 && (
            <details className="rounded-md border border-[color:var(--line-1)] p-3 text-xs" style={{ background: "var(--surface-2)" }}>
              <summary className="cursor-pointer font-semibold text-ash select-none">
                内部核对区：{preview.excluded_count} 条不纳入导出的条目及具体原因（此区内容不会写入文件）
              </summary>
              <div className="mt-2 space-y-2">
                {preview.items.filter(i => !i.exportable).map(i => (
                  <div key={i.index} className="rounded p-2 min-w-0" style={{ background: "var(--surface-1)" }}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Capsule color={QUIET}>不导出</Capsule>
                      <span className="text-pewter">第 {i.index + 1} 条</span>
                      <span className="text-ash break-words">{i.text.slice(0, 60) || "（正文为空）"}</span>
                    </div>
                    <ul className="m-0 mt-1 pl-4 text-ash space-y-0.5 leading-relaxed">
                      {i.reasons.map((r, k) => <li key={k} className="break-words">{r}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}

      <div className="rounded-md p-3 space-y-2 text-xs leading-6" style={{ background: "var(--surface-2)" }}>
        <div className="font-semibold text-bone">隐私核对与授权边界</div>
        <ul className="m-0 pl-4 text-ash space-y-0.5">
          <li>默认只包含你核对后的「条目正文」与「简历标题」；原文、量化依据、私人备注、内部编号、关联链接与路径均不会写入。</li>
          <li>本地规则会拦截档案人物名称、编号模式、路径分隔符与备注标记，但仍需本人确认是否含其他敏感信息（如电话、公司机密）。</li>
          <li>导出完全在本地离线进行：不上传、不调用外部 AI、不自动分享；不会覆盖同名已有文件，取消对话框不改动任何数据。</li>
        </ul>
        <label className="flex items-start gap-2 cursor-pointer text-bone font-semibold pt-1">
          <input type="checkbox" className="mt-1" checked={privacyAck && fresh} disabled={!preview?.ready || !fresh || busy}
            onChange={e => onPrivacyAck(e.target.checked)} />
          <span>我已逐项核对上方实际对外内容，确认不含第三人身份、私人备注、内部编号或路径，并单独确认导出。</span>
        </label>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button type="button" className="action primary" disabled={!canExport} onClick={onExport}>
            导出 UTF-8 简历文件…
          </button>
          <span className="text-pewter">点击后由系统「另存为」选择本地路径（默认 .md，也可选 .txt）。</span>
        </div>
      </div>
    </div>
  )
}
