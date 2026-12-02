// uPlot charts: fan (balance percentiles), retirement income stack, actual-vs-projected history.
// Colors come from CSS variables (theme-aware); charts are rebuilt when the theme or data change.
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { FanBands, IncomeBreakdown } from '../../engine/types';
import { effectiveTheme, cssVar } from '../theme';
import { age, moneyAxis, moneyCompact } from '../format';

export function alpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

interface Theme { text: string; text2: string; grid: string; axis: string; surface: string; s: string[] }
function theme(): Theme {
  return {
    text: cssVar('--text'), text2: cssVar('--text-2'), grid: cssVar('--grid'), axis: cssVar('--axis'), surface: cssVar('--surface'),
    s: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => cssVar(`--s${i}`)),
  };
}

function baseAxes(t: Theme, yFmt: (v: number) => string, xFmt?: (v: number) => string): uPlot.Axis[] {
  const font = '12px system-ui, -apple-system, sans-serif';
  return [
    {
      stroke: t.text2, font, grid: { show: false }, ticks: { stroke: t.axis, width: 1, size: 4 }, size: 28,
      values: (_u, splits) => splits.map((v) => (xFmt ? xFmt(v) : String(Math.round(v)))),
    },
    {
      stroke: t.text2, font, grid: { stroke: t.grid, width: 1 }, ticks: { show: false }, gap: 4,
      // Fit the longest tick label (≈7px per char at 12px) so "$1.5M" / "$20T" are never clipped at 375px.
      size: (_u, values) => Math.max(40, Math.ceil(Math.max(0, ...(values ?? []).map((v) => String(v).length)) * 7.2) + 10),
      values: (_u, splits) => splits.map(yFmt),
    },
  ];
}

/** Generic uPlot host: responsive width, destroy on unmount, pointer/touch inspect. */
function UPlot(props: {
  build: (width: number, t: Theme) => uPlot.Options;
  data: uPlot.AlignedData;
  onInspect?: (idx: number | null) => void;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const themeName = effectiveTheme.value;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const t = theme();
    const width = Math.max(260, el.clientWidth || 340);
    const opts = props.build(width, t);
    const u = new uPlot(opts, props.data, el);
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w > 0 && Math.abs(w - u.width) > 1) u.setSize({ width: w, height: u.height });
    });
    ro.observe(el);
    const over = u.over;
    over.style.touchAction = 'pan-y';
    const inspect = (e: PointerEvent) => {
      const r = over.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (x < 0 || x > r.width) return;
      const idx = u.posToIdx(x);
      props.onInspect?.(idx);
      u.setCursor({ left: u.valToPos(u.data[0][idx], 'x'), top: 10 });
    };
    over.addEventListener('pointerdown', inspect);
    over.addEventListener('pointermove', inspect);
    return () => {
      ro.disconnect();
      over.removeEventListener('pointerdown', inspect);
      over.removeEventListener('pointermove', inspect);
      u.destroy();
    };
  }, [props.data, themeName, props.build]);
  return <div class="chart-wrap" ref={ref} role="img" aria-label={props.label} />;
}

function cursorOpts(_t: Theme): uPlot.Cursor {
  return { drag: { x: false, y: false, setScale: false }, points: { show: false }, x: true, y: false };
}

function vline(x: number, color: string, label: string) {
  return (u: uPlot) => {
    const ctx = u.ctx;
    const px = Math.round(u.valToPos(x, 'x', true));
    if (px < u.bbox.left || px > u.bbox.left + u.bbox.width) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1 * devicePixelRatio;
    ctx.beginPath();
    ctx.moveTo(px, u.bbox.top);
    ctx.lineTo(px, u.bbox.top + u.bbox.height);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = `${11 * devicePixelRatio}px system-ui, -apple-system, sans-serif`;
    const w = ctx.measureText(label).width;
    const left = px + 4 * devicePixelRatio + w > u.bbox.left + u.bbox.width ? px - 4 * devicePixelRatio - w : px + 4 * devicePixelRatio;
    ctx.fillText(label, left, u.bbox.top + 12 * devicePixelRatio);
    ctx.restore();
  };
}

/** Small "▲ clipped" note at the top-right of the plot when the y-range is capped below the band's top. */
function clipNote(color: string) {
  return (u: uPlot) => {
    const ctx = u.ctx;
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = `${10 * devicePixelRatio}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText('▲ clipped', u.bbox.left + u.bbox.width - 2 * devicePixelRatio, u.bbox.top + 24 * devicePixelRatio);
    ctx.restore();
  };
}

// ------------------------------------------------------------------ fan chart

export function FanChart(props: {
  years: Int16Array; ageMe: Float64Array; ageWife: Float64Array; fan: FanBands; retirementIdx: number;
  names: { me: string; wife: string }; modeLabel: string; height?: number;
}) {
  const { years, fan, retirementIdx } = props;
  const [idx, setIdx] = useState<number | null>(null);
  const data = useMemo<uPlot.AlignedData>(() => [
    Array.from(years), Array.from(fan.p10), Array.from(fan.p25), Array.from(fan.p50), Array.from(fan.p75), Array.from(fan.p90),
  ], [years, fan]);
  const h = props.height ?? 200;
  const { yMax, clipped } = useMemo(() => {
    let m90 = 1, m75 = 1;
    for (let i = 0; i < fan.p90.length; i++) { m90 = Math.max(m90, fan.p90[i]); m75 = Math.max(m75, fan.p75[i]); }
    const yMax = Math.min(m90 * 1.05, m75 * 1.6);
    return { yMax, clipped: yMax < m90 };
  }, [fan]);
  const retireYear = years[retirementIdx] ?? years[0];
  const build = useMemo(() => (width: number, t: Theme): uPlot.Options => ({
    width, height: h,
    legend: { show: false },
    cursor: cursorOpts(t),
    // Cap the y-axis so the long p90 tail does not flatten the median; the readout still gives exact values.
    scales: { x: { time: false }, y: { range: () => [0, yMax] } },
    axes: baseAxes(t, moneyAxis),
    series: [
      {},
      { stroke: 'transparent', points: { show: false } },
      { stroke: 'transparent', points: { show: false } },
      { stroke: t.s[0], width: 2, points: { show: false } },
      { stroke: 'transparent', points: { show: false } },
      { stroke: 'transparent', points: { show: false } },
    ],
    bands: [
      { series: [5, 1], fill: alpha(t.s[0], 0.16) },
      { series: [4, 2], fill: alpha(t.s[0], 0.30) },
    ],
    // Marker = RunResult.retirementYearIdx, the same year as the "Balance at retirement" KPI.
    hooks: { draw: [vline(retireYear, t.text2, `Retire ${retireYear}`), ...(clipped ? [clipNote(t.text2)] : [])] },
  }), [h, years, retireYear, yMax, clipped]);
  const i = idx ?? retirementIdx;
  const n = years.length;
  return (
    <div>
      <UPlot build={build} data={data} onInspect={setIdx} label={`Balance range chart, ${props.modeLabel}. ${fanSummary(props)}`} />
      <div class="legend" aria-hidden="true">
        <span><span class="ln" style={`background:${cssVarSafe('--s1')}`} />Median</span>
        <span><span class="sw" style={`background:${alpha(cssVarSafe('--s1'), 0.45)}`} />25th–75th pct</span>
        <span><span class="sw" style={`background:${alpha(cssVarSafe('--s1'), 0.2)}`} />10th–90th pct</span>
        {clipped && <span>▲ top of band clipped</span>}
      </div>
      {clipped && <span class="sr-only">The top of the 90th-percentile band is above the chart's range; exact values are in the readout.</span>}
      {i >= 0 && i < n && (
        <div class="chart-readout" aria-live="polite">
          <b>{years[i]}</b> · ages {age(Math.floor(props.ageMe[i]))}/{age(Math.floor(props.ageWife[i]))} · median <b>{moneyCompact(fan.p50[i])}</b>
          {' '}· middle 50% {moneyCompact(fan.p25[i])}–{moneyCompact(fan.p75[i])} · 10–90% {moneyCompact(fan.p10[i])}–{moneyCompact(fan.p90[i])}
        </div>
      )}
    </div>
  );
}

function cssVarSafe(n: string): string {
  return typeof document === 'undefined' ? '#888' : cssVar(n);
}

export function fanSummary(p: { years: Int16Array; fan: FanBands; retirementIdx: number }): string {
  const r = p.retirementIdx, last = p.years.length - 1;
  return `At retirement (${p.years[r]}) the median balance is ${moneyCompact(p.fan.p50[r])} (10th–90th percentile ${moneyCompact(p.fan.p10[r])} to ${moneyCompact(p.fan.p90[r])}). ` +
    `In ${p.years[last]} the median is ${moneyCompact(p.fan.p50[last])} and the 10th percentile ${moneyCompact(p.fan.p10[last])}.`;
}

// ------------------------------------------------------------------ income stack

export const INCOME_SERIES: { key: keyof IncomeBreakdown; label: (n: { me: string; wife: string }) => string; slot: number }[] = [
  { key: 'portfolioWithdrawals', label: () => 'Portfolio withdrawals', slot: 1 },
  { key: 'pensions', label: () => 'Pensions', slot: 2 },
  { key: 'ssMe', label: (n) => `Social Security — ${n.me}`, slot: 3 },
  { key: 'ssWife', label: (n) => `Social Security — ${n.wife}`, slot: 4 },
  { key: 'otherIncome', label: () => 'Other income', slot: 5 },
];

export function incomeStart(inc: IncomeBreakdown, retirementIdx: number): number {
  const n = inc.spending.length;
  for (let t = 0; t < n; t++) {
    if (inc.spending[t] > 0 || inc.portfolioWithdrawals[t] > 0 || inc.pensions[t] > 0 || inc.ssMe[t] > 0 || inc.ssWife[t] > 0) return Math.min(t, retirementIdx + 1);
  }
  return Math.min(retirementIdx + 1, n - 1);
}

export function IncomeChart(props: {
  years: Int16Array; ageMe: Float64Array; ageWife: Float64Array; inc: IncomeBreakdown; retirementIdx: number;
  names: { me: string; wife: string }; modeLabel: string;
}) {
  const { years, inc, retirementIdx } = props;
  const s = incomeStart(inc, retirementIdx);
  const n = years.length;
  const [idx, setIdx] = useState<number | null>(null);
  const data = useMemo<uPlot.AlignedData>(() => {
    const xs: number[] = [];
    const cums: number[][] = INCOME_SERIES.map(() => []);
    const exp: number[] = [];
    for (let t = s; t < n; t++) {
      xs.push(years[t]);
      let c = 0;
      INCOME_SERIES.forEach((ser, k) => { c += Math.max(0, inc[ser.key][t]); cums[k].push(c); });
      exp.push(inc.spending[t] + inc.healthcare[t] + inc.taxes[t]);
    }
    // draw tallest (cumulative total) first so smaller stacks paint over it
    return [xs, ...cums.slice().reverse(), exp];
  }, [years, inc, s]);
  const build = useMemo(() => (width: number, t: Theme): uPlot.Options => {
    const bars = uPlot.paths.bars!({ size: [0.78, 22], align: 0 });
    const order = INCOME_SERIES.slice().reverse();
    return {
      width, height: 220,
      legend: { show: false },
      cursor: cursorOpts(t),
      scales: { x: { time: false, range: (_u, min, max) => [min - 0.6, max + 0.6] }, y: { range: (_u, _min, max) => [0, Math.max(1, max) * 1.08] } },
      axes: baseAxes(t, moneyAxis),
      series: [
        {},
        ...order.map((ser) => ({ fill: t.s[ser.slot - 1], stroke: t.surface, width: 1, paths: bars, points: { show: false } } as uPlot.Series)),
        { stroke: t.text, width: 2, points: { show: false } } as uPlot.Series,
      ],
    };
  }, []);
  const di = idx ?? Math.max(0, Math.min(n - 1 - s, retirementIdx + 1 - s));
  const t = s + di;
  const total = (k: keyof IncomeBreakdown) => inc[k][t] ?? 0;
  return (
    <div>
      <UPlot build={build} data={data} onInspect={setIdx} label={`Retirement income by source per year, ${props.modeLabel}. ${incomeSummary(props)}`} />
      <div class="legend">
        {INCOME_SERIES.map((ser) => (
          <span key={ser.key}><span class="sw" style={`background:${cssVarSafe(`--s${ser.slot}`)}`} />{ser.label(props.names)}</span>
        ))}
        <span><span class="ln" style={`background:${cssVarSafe('--text')}`} />Expenses (spending + healthcare + taxes)</span>
      </div>
      {t < n && (
        <div class="chart-readout" aria-live="polite">
          <b>{years[t]}</b> · ages {Math.floor(props.ageMe[t])}/{Math.floor(props.ageWife[t])}<br />
          {INCOME_SERIES.filter((ser) => total(ser.key) > 0.5).map((ser) => (
            <span key={ser.key}>{ser.label(props.names)} <b>{moneyCompact(total(ser.key))}</b> · </span>
          ))}
          Expenses <b>{moneyCompact(total('spending') + total('healthcare') + total('taxes'))}</b>
          {' '}(spending {moneyCompact(total('spending'))}, healthcare {moneyCompact(total('healthcare'))}, taxes {moneyCompact(total('taxes'))})
          {total('shortfall') > 0.5 && <span class="bad-text"> · shortfall <b>{moneyCompact(total('shortfall'))}</b></span>}
        </div>
      )}
    </div>
  );
}

export function incomeSummary(p: { years: Int16Array; inc: IncomeBreakdown; retirementIdx: number }): string {
  const s = incomeStart(p.inc, p.retirementIdx);
  const t = Math.min(s + 1, p.years.length - 1);
  const parts = INCOME_SERIES.filter((x) => p.inc[x.key][t] > 0.5).map((x) => `${x.key === 'portfolioWithdrawals' ? 'withdrawals' : x.key} ${moneyCompact(p.inc[x.key][t])}`);
  return `In ${p.years[t]}: ${parts.join(', ') || 'no income'}; expenses ${moneyCompact(p.inc.spending[t] + p.inc.healthcare[t] + p.inc.taxes[t])}.`;
}

// ------------------------------------------------------------------ actual vs projected

export function HistoryChart(props: {
  projected: { x: number; y: number }[];
  actual: { x: number; y: number; label: string }[];
  summary: string;
}) {
  const [idx, setIdx] = useState<number | null>(null);
  const merged = useMemo(() => {
    const xs = Array.from(new Set([...props.projected.map((p) => p.x), ...props.actual.map((p) => p.x)])).sort((a, b) => a - b);
    const pm = new Map(props.projected.map((p) => [p.x, p.y]));
    const am = new Map(props.actual.map((p) => [p.x, p.y]));
    return { xs, proj: xs.map((x) => pm.get(x) ?? null), act: xs.map((x) => am.get(x) ?? null) };
  }, [props.projected, props.actual]);
  const data = useMemo<uPlot.AlignedData>(() => [merged.xs, merged.proj, merged.act], [merged]);
  const build = useMemo(() => (width: number, t: Theme): uPlot.Options => ({
    width, height: 200,
    legend: { show: false },
    cursor: cursorOpts(t),
    scales: { x: { time: false }, y: { range: (_u, min, max) => [Math.max(0, min * 0.9), Math.max(1, max) * 1.05] } },
    axes: baseAxes(t, moneyAxis, (v) => (Math.abs(v - Math.round(v)) < 1e-6 ? String(Math.round(v)) : '')),
    series: [
      {},
      { stroke: t.s[1], width: 2, spanGaps: true, points: { show: false } },
      { stroke: t.s[0], width: 2, spanGaps: true, points: { show: true, size: 8, width: 2, stroke: t.surface, fill: t.s[0] } },
    ],
  }), []);
  const i = idx;
  return (
    <div>
      <UPlot build={build} data={data} onInspect={setIdx} label={`Actual versus projected balance. ${props.summary}`} />
      <div class="legend">
        <span><span class="ln" style={`background:${cssVarSafe('--s1')}`} />Actual (snapshots)</span>
        <span><span class="ln" style={`background:${cssVarSafe('--s2')}`} />Projected</span>
      </div>
      <div class="chart-readout" aria-live="polite">
        {i != null && merged.xs[i] != null ? (
          <>
            <b>{fmtDecYear(merged.xs[i])}</b>
            {merged.act[i] != null && <> · actual <b>{moneyCompact(merged.act[i])}</b></>}
            {merged.proj[i] != null && <> · projected <b>{moneyCompact(merged.proj[i])}</b></>}
          </>
        ) : 'Tap the chart to inspect a point.'}
      </div>
    </div>
  );
}

function fmtDecYear(x: number): string {
  const y = Math.floor(x + 1e-9);
  const m = Math.min(11, Math.round((x - y) * 12));
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m]} ${y}`;
}

// ------------------------------------------------------------------ segmented bar (part-to-whole)

export function SegBar(props: { parts: { key: string; label: string; value: number; color: string }[]; title: string; children?: ComponentChildren }) {
  const total = props.parts.reduce((s, p) => s + p.value, 0);
  const shown = props.parts.filter((p) => p.value > 0);
  if (total <= 0) return <p class="muted small">No balances yet.</p>;
  return (
    <div>
      <div class="segbar" role="img" aria-label={`${props.title}: ${shown.map((p) => `${p.label} ${((100 * p.value) / total).toFixed(0)}%`).join(', ')}`}>
        {shown.map((p) => <span key={p.key} style={`flex:${p.value} 1 0; background:${p.color}`} />)}
      </div>
      <div class="alloc-list">
        {shown.map((p) => (
          <>
            <span class="sw" style={`background:${p.color}`} aria-hidden="true" />
            <span>{p.label}</span>
            <span class="muted">{moneyCompact(p.value)}</span>
            <b>{((100 * p.value) / total).toFixed(0)}%</b>
          </>
        ))}
      </div>
    </div>
  );
}
