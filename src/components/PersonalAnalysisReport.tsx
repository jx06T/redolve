import { ArrowRight, BarChart3, ChevronDown, Search, NotebookPen } from 'lucide-react';
import { AnalysisCitations } from './AnalysisCitations';
import { ExpandableAnalysisText } from './ExpandableAnalysisText';
import { RichText } from './RichText';
import { Link } from 'react-router-dom';
import type { AnalysisMetric, AnalysisReport, AnalysisStats } from '../types/analysis';

const button = 'min-h-11 rounded-xl border border-border-subtle bg-surface px-4 py-2 text-sm disabled:opacity-40';
const tableClass = 'w-full text-left text-sm [&_th]:pb-3 [&_th]:font-medium [&_th]:text-text-muted [&_td]:py-3 [&_td]:pr-3';

function UnitPracticeResult({ unit, previousLabel, showComparison }: { unit: AnalysisMetric; previousLabel: string; showComparison: boolean }) {
  const { practice, previous, sameQuestions } = unit;
  return <div className="space-y-1 tabular-nums">
    {unit.attempts ? <p>{practice && <>重作 {practice.attemptedQuestions} 題 · </>}答對 {unit.correct}／{unit.attempts} 次</p> : <p>尚無作答</p>}
    {practice && practice.attemptedQuestions > 0 && practice.attemptedQuestions < unit.attempts && <p className="text-xs text-text-muted">
      各題末次答對 {practice.latestCorrect} 題
    </p>}
    {!!practice?.repeatedQuestions && <p className="text-xs text-text-muted">
      期內同題 {practice.repeatedQuestions} 題 · 錯轉對 {practice.changedToCorrect} 題 · 對轉錯 {practice.changedToIncorrect} 題
    </p>}
    {showComparison && previous && <p className="text-xs text-text-muted">
      {previousLabel} · {previous.attemptedQuestions !== undefined && <>重作 {previous.attemptedQuestions} 題 · </>}答對 {previous.correct}／{previous.attempts} 次
    </p>}
    {showComparison && sameQuestions && <p className="text-xs text-text-muted">
      兩期同題 {sameQuestions.count} 題 · 錯轉對 {sameQuestions.changedToCorrect} 題 · 對轉錯 {sameQuestions.changedToIncorrect} 題
    </p>}
  </div>;
}

export function AnalysisStatsSummary({ stats }: { stats: AnalysisStats }) {
  return <div className="space-y-3">
    <dl className="grid grid-cols-3 divide-x divide-border-subtle rounded-2xl bg-page-bg/70 py-4">
      {[['題庫總數', stats.questions], [stats.cycle ? '階段新增作答' : `近 ${stats.days} 天作答`, stats.attempts], ['重作答對', stats.attempts ? `${stats.correct}／${stats.attempts}` : '—']].map(([label, value]) =>
        <div key={label} className="min-w-0 px-3 sm:px-5"><dt className="text-xs text-text-muted">{label}</dt><dd className="mt-2 break-words text-xl font-semibold tabular-nums sm:text-2xl">{value}</dd></div>)}
    </dl>
    {!stats.attempts && <p className="text-sm text-text-muted">{stats.cycle ? '此階段尚無新增重作紀錄' : '所選天數內尚無重作紀錄'}，無法據此判斷進步或退步。</p>}
  </div>;
}

/** Detailed statistics are rendered once, below the report's interpretation. */
export function AnalysisStatsContent({ stats, showComparison = true }: { stats: AnalysisStats; showComparison?: boolean }) {
  const comparison = showComparison ? stats.comparison : undefined;
  return <div className="space-y-6">
    <p className="text-xs leading-6 text-text-muted">{stats.cycle ? '資料接收範圍' : '作答時間範圍'} {new Date(stats.from).toLocaleDateString()} 至 {new Date(stats.cutoff).toLocaleString()}；題庫總數包含範圍外收錄的題目。</p>
    {stats.cycle && <p className="text-sm leading-7">{stats.cycle.kind === 'baseline' ? '首次基準' : '自上份總結後'}：新增題目 {stats.cycle.changes.newQuestions} 題、學習資料更新 {stats.cycle.changes.updatedQuestions} 題、新作答 {stats.cycle.changes.newAttempts} 次、結果更正 {stats.cycle.changes.correctedAttempts} 次。結果更正不算新增練習。</p>}
    <section aria-label="作答變化" className="space-y-3">
      <h3 className="font-medium">作答變化</h3>
      {comparison ? <>
        <p className="text-xs leading-6 text-text-muted">前期 {new Date(comparison.from).toLocaleDateString()} 至 {new Date(comparison.cutoff).toLocaleDateString()}；前後各 {stats.days} 天，題目組合可能不同。</p>
        <div className="overflow-x-auto"><table className={tableClass}>
          <caption className="sr-only">前後兩期作答比較</caption>
          <thead><tr><th>紀錄</th><th>前期</th><th>本期</th></tr></thead>
          <tbody className="divide-y divide-border-subtle">
            <tr><td>答對／作答</td><td>{comparison.correct}／{comparison.attempts}</td><td>{stats.correct}／{stats.attempts}</td></tr>
            <tr><td>自動判分／自評</td><td>{comparison.automatic}／{comparison.self}</td><td>{stats.automatic}／{stats.self}</td></tr>
            <tr><td>查看原圖</td><td>{comparison.viewedImage} 次</td><td>{stats.viewedImage} 次</td></tr>
            <tr><td>兩期同題答對／作答<br /><span className="text-xs text-text-muted">共 {comparison.matchedQuestions} 題</span></td><td>{comparison.previousMatchedCorrect}／{comparison.previousMatchedAttempts}</td><td>{comparison.currentMatchedCorrect}／{comparison.currentMatchedAttempts}</td></tr>
          </tbody>
        </table></div>
      </> : null}
      {!!stats.repeatedQuestions && <p className="text-sm leading-7">期間內同題重作至少兩次：{stats.repeatedQuestions} 題；首次錯、末次對 {stats.changedToCorrect} 題，首次對、末次錯 {stats.changedToIncorrect} 題。</p>}
      <p className="text-xs leading-6 text-text-muted">以上反映產品中的重作結果；不同題目組合、自評或查看原圖都可能影響表現，不能當作整科能力分數。</p>
    </section>
    <div className="grid gap-6 border-t border-border-subtle pt-6 md:grid-cols-2 md:gap-8">
      <section aria-label="單元表現" className="min-w-0 space-y-4">
        <h3 className="font-medium">單元表現</h3>
        {stats.units.length ? <div className="overflow-x-auto"><table className={tableClass}>
          <caption className="sr-only">各單元題數與重作結果</caption>
          <thead><tr><th>單元</th><th className="whitespace-nowrap">收錄</th><th>重作結果</th></tr></thead>
          <tbody className="divide-y divide-border-subtle align-top">{stats.units.map(unit => <tr key={unit.id}><td className="break-words">{unit.label}</td><td className="tabular-nums">{unit.questions}</td><td>
            <UnitPracticeResult unit={unit} showComparison={showComparison} previousLabel={stats.cycle ? '上份報告' : '前期'} />
          </td></tr>)}</tbody>
        </table></div> : <p className="text-sm text-text-muted">尚無單元資料。</p>}
        {showComparison && stats.units.some(unit => unit.sameQuestions) && <p className="text-xs leading-6 text-text-muted">兩期同題以各期最後一次有效作答比較，且本期作答時間須晚於前期。</p>}
      </section>
      <section aria-label="資料組成" className="min-w-0 space-y-4">
        <h3 className="font-medium">資料組成</h3>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 text-sm [&_dt]:text-text-muted [&_dd]:text-right [&_dd]:tabular-nums">
          <dt>使用者已確認</dt><dd>{stats.confirmed} 題</dd>
          {stats.aiRecognized !== undefined && <><dt>AI 辨識、尚未確認</dt><dd>{stats.aiRecognized} 題</dd></>}
          {stats.withoutRevision !== undefined && <><dt>尚未整理辨識資料</dt><dd>{stats.withoutRevision} 題</dd></>}
          <dt>可用題文</dt><dd>{stats.prepared} 題</dd>
          {stats.missingCorrectAnswer !== undefined && <><dt>缺少正解</dt><dd>{stats.missingCorrectAnswer} 題</dd></>}
          {stats.missingOriginalAnswer !== undefined && <><dt>缺少本人原作答</dt><dd>{stats.missingOriginalAnswer} 題</dd></>}
          {stats.sources && <><dt>上傳／存入</dt><dd>{stats.sources.owned}／{stats.sources.saved} 題</dd></>}
          <dt>自動判分／自評</dt><dd>{stats.automatic}／{stats.self} 次</dd>
          <dt>提交前查看原圖</dt><dd>{stats.viewedImage} 次</dd>
        </dl>
        {!!stats.missingOriginalAnswer && <p className="text-xs leading-6 text-text-muted">存入題的本人原作答可保持空白。</p>}
      </section>
    </div>
    <section aria-label="每日紀錄" className="space-y-3 border-t border-border-subtle pt-6">
      <h3 className="font-medium">每日紀錄</h3>
      {stats.daily?.length ? <div className="overflow-x-auto"><table className={tableClass}>
        <caption className="pb-3 text-left text-xs text-text-muted">依 {stats.timezone || 'UTC'} 的{stats.cycle ? '原始作答接收日' : '作答日'}分日；不同日期的題目組合可能不同。</caption>
        <thead><tr><th>日期</th><th>答對／作答</th><th>自動／自評</th></tr></thead>
        <tbody className="divide-y divide-border-subtle">{stats.daily.map(point => <tr key={point.date}><td className="whitespace-nowrap">{point.date}</td><td>{point.correct}／{point.attempts}</td><td>{point.automatic}／{point.self}</td></tr>)}</tbody>
      </table></div> : <p className="text-sm text-text-muted">這份統計沒有每日明細。</p>}
    </section>
  </div>;
}

export function PersonalAnalysisReport({ report, busy, onPractice, onReload }: {
  report: AnalysisReport; busy: boolean; onPractice: (ids: string[]) => void; onReload: () => void;
}) {
  const findings = report.expired ? [] : report.interpretation?.findings || [];
  const groups = [
    { label: '單元表現', description: '從重作紀錄安排複習重點', icon: BarChart3,
      tone: 'bg-primary/8 border-primary/15', iconTone: 'bg-primary/10 text-primary-600 dark:text-primary-700',
      findings: findings.filter(f => f.kind === 'unit_performance') },
    { label: '具體錯法', description: '核對訂正線索與可能的混淆', icon: Search,
      tone: 'bg-status-warning/8 border-status-warning/20', iconTone: 'bg-status-warning/15 text-text-main',
      findings: findings.filter(f => f.kind === 'error_pattern') },
    { label: '其他觀察', description: '補充線索與後續複習方向', icon: NotebookPen,
      tone: 'bg-page-bg/70 border-border-subtle', iconTone: 'bg-page-bg text-text-soft',
      findings: findings.filter(f => f.kind !== 'unit_performance' && f.kind !== 'error_pattern') },
  ].filter(group => group.findings.length);
  return <section className="space-y-7 rounded-3xl border border-border-subtle bg-surface p-5 md:p-7" aria-label="分析報告">
    <section aria-label="報告總覽" className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-semibold">{report.stats.cycle?.kind === 'baseline' ? '首次學習基準' : report.stats.cycle ? '階段總結' : '報告總覽'}</h2><p className="mt-1 text-xs leading-6 text-text-muted">{report.stats.cycle ? `${report.stats.cycle.kind === 'baseline' ? '截至' : `自 ${new Date(report.stats.from).toLocaleDateString()} 至`} ${new Date(report.stats.cutoff).toLocaleString()}` : `${report.source?'外部 AI 報告':'舊版報告'} · 近 ${report.stats.days} 天作答觀察`}</p>{report.source&&<p className="text-xs text-text-muted break-all">{report.source.provider} · {report.source.model}</p>}</div>
        <time dateTime={report.createdAt} className="text-xs text-text-muted">{new Date(report.createdAt).toLocaleString()}</time>
      </header>
      <AnalysisStatsSummary stats={report.stats} />
      {report.status === 'pending' && <p role="status" className="text-sm text-text-muted">正在產生解讀，完成後顯示在這裡…</p>}
      {report.error && <p role="alert" className="text-sm">{report.error}</p>}
      {report.status === 'failed' && !report.expired && <p className="text-sm text-text-muted">這份統計仍保留，可按下方按鈕沿用原資料重試。</p>}
      {!report.expired && (report.status === 'pending' || report.status === 'failed') && <button className={button} disabled={busy} onClick={onReload}>{report.status === 'pending' ? '繼續／重新載入報告' : '重試這份報告'}</button>}
      {report.interpretation?.overview && !report.expired && <div className="space-y-2 rounded-2xl border border-primary/15 bg-primary/5 px-4 py-4 sm:px-5">
        <h3 className="text-sm font-semibold text-primary-600 dark:text-primary-700">本期摘要</h3>
        <ExpandableAnalysisText text={report.interpretation.overview} />
      </div>}
      {report.expired && <p className="text-sm text-text-muted">詳細解讀已到期，保留當時的數字摘要。</p>}
    </section>
    {!report.expired && report.status === 'complete' && <section aria-label="分析重點" className="border-t border-border-subtle pt-6">
      <div className="mb-5 flex items-baseline justify-between gap-3"><h2 className="text-lg font-semibold">分析重點</h2><span className="text-xs text-text-muted">{findings.length} 項觀察</span></div>
      {groups.length ? <div className="space-y-5">{groups.map(group => <section key={group.label} aria-label={group.label} className={'min-w-0 rounded-2xl border p-3 sm:p-4 ' + group.tone}>
        <header className="mb-3 flex items-center gap-3 px-1">
          <span className={'flex size-10 shrink-0 items-center justify-center rounded-xl ' + group.iconTone}><group.icon size={19} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{group.label}</h3><p className="mt-1 text-xs leading-5 text-text-soft">{group.description}</p></div>
          <span className="shrink-0 text-xs tabular-nums text-text-soft">{group.findings.length} 項</span>
        </header>
        <div className="space-y-3">{group.findings.map((finding, index) => <article key={`${index}:${finding.title}`} className="min-w-0 space-y-3 rounded-xl border border-border-subtle bg-surface p-4 sm:p-5">
          <h4 className="break-words text-base font-semibold leading-7"><RichText inline text={finding.title} /></h4>
          <ExpandableAnalysisText text={finding.explanation} lines={2} footer={finding.evidenceIds.length ? <>
            <AnalysisCitations ids={finding.evidenceIds} evidence={report.evidence} />
            {finding.practiceQuestionIds?.length !== 0 && <button type="button" disabled={busy} className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary/8 px-3 text-sm text-primary-600 hover:bg-primary/12 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40 dark:text-primary-700" onClick={() => onPractice(finding.practiceQuestionIds ?? finding.evidenceIds)}>練習本組<ArrowRight size={15} aria-hidden="true" /></button>}
            <Link className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm text-primary hover:bg-primary/10" to={`/practice/sets?subject=${encodeURIComponent(report.stats.scope.subjectId)}&questions=${encodeURIComponent((finding.practiceQuestionIds?.length?finding.practiceQuestionIds:finding.evidenceIds).slice(0,10).join(','))}&weaknesses=${encodeURIComponent((finding.weaknessIds||[]).join(','))}`}>生成類似題</Link>
          </> : undefined} />
          {finding.suggestedAction&&<div className="rounded-xl bg-page-bg p-3 text-sm"><span className="font-medium">複習方向</span><RichText text={finding.suggestedAction} className="mt-1"/></div>}
          {!!finding.metricIds.length && <details className="group/metric border-t border-border-subtle pt-1 text-xs text-text-soft">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
              查看統計依據<ChevronDown size={14} className="shrink-0 group-open/metric:rotate-180" aria-hidden="true" />
            </summary>
            <ul className="space-y-3 rounded-xl bg-page-bg p-3">{finding.metricIds.map(id => {
              const unit = report.stats.units.find(value => value.id === id);
              return id === 'subject' ? <li key={id}>全科收錄 {report.stats.questions} 題 · 答對 {report.stats.correct}／{report.stats.attempts} 次</li>
                : unit ? <li key={id}><p className="mb-1 font-medium">{unit.label} · 收錄 {unit.questions} 題</p>
                  <UnitPracticeResult unit={unit} showComparison previousLabel={report.stats.cycle ? '上份報告' : '前期'} />
                </li> : null;
            })}</ul>
          </details>}
        </article>)}</div>
      </section>)}</div> : <p className="py-4 text-sm text-text-muted">目前沒有足夠依據提供具體解讀，可先整理題文、答案或累積重作紀錄。</p>}
    </section>}
    <details className="group border-t border-border-subtle pt-5">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden"><h2 className="font-semibold"><span>數據詳情</span><span className="mt-1 block text-xs font-normal text-text-muted">報告當時的變化、各單元與資料組成</span></h2><ChevronDown size={17} className="shrink-0 text-text-muted group-open:rotate-180" aria-hidden="true" /></summary>
      <div className="mt-5">
        {!report.expired && report.status === 'complete' && <p className="mb-4 text-xs leading-6 text-text-muted">全科統計涵蓋當時所有持有題目；AI 深讀 {report.evidence.length} 題，使用文字與作答資料，未重新掃描原圖。</p>}
        <AnalysisStatsContent stats={report.stats} />
      </div>
    </details>
  </section>;
}
