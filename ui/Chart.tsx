import { useDeferredValue, useLayoutEffect, useRef, memo } from "react";
import { init, use, graphic } from "echarts/core";
import type { ECharts } from "echarts/core";
import { LineChart } from "echarts/charts";
import {
  TooltipComponent,
  GridComponent,
  MarkLineComponent,
  MarkPointComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import {
  clock,
  colors,
  labels,
  metrics,
  series,
  gapLinks,
  gapMs,
  smoothSeries,
  plotIndices,
  durationRange,
  trendDurations,
  formatDuration,
  strengthRange,
  smoothingStrengths,
  smoothingWindowMs,
  formatWindow,
} from "./model";
import type { Point, Metric } from "./model";
import {
  setSmoothing,
  setSmoothingStrength,
  setTrendMinutes,
  toggleTrendMetric,
  useMonitor,
} from "./store";
import { Activity, Clock3, Spline } from "lucide-react";
use([
  LineChart,
  TooltipComponent,
  GridComponent,
  MarkLineComponent,
  MarkPointComponent,
  CanvasRenderer,
]);

export function Spark({ metric, points }: { metric: Metric; points: Point[] }) {
  const data = points.slice(-40);
  const values = data.map((p) => p[metric]).filter((v) => v != null);
  if (values.length < 2) return null;
  const min = Math.min(...values),
    max = Math.max(...values);
  const scale = Math.max(max - min, 2);
  const segments: string[][] = [];
  data.forEach((p, i) => {
    const v = p[metric];
    if (v == null) return;
    if (!i || data[i - 1][metric] == null || p.t - data[i - 1].t > gapMs)
      segments.push([]);
    segments
      .at(-1)!
      .push(
        ((i * 100) / (data.length - 1)).toFixed(1) +
          "," +
          (27 - ((v - min) * 23) / scale).toFixed(2),
      );
  });
  return (
    <svg
      className="spark"
      viewBox="0 0 100 34"
      preserveAspectRatio="none"
      aria-hidden
    >
      <defs>
        <linearGradient id={metric} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={colors[metric]} stopOpacity=".21" />
          <stop offset="1" stopColor={colors[metric]} stopOpacity="0" />
        </linearGradient>
      </defs>
      {segments.map((seg, i) => (
        <g key={i}>
          <polygon
            points={
              seg[0].split(",")[0] +
              ",34 " +
              seg.join(" ") +
              " " +
              seg.at(-1)!.split(",")[0] +
              ",34"
            }
            fill={"url(#" + metric + ")"}
          />
          <polyline
            points={seg.join(" ")}
            stroke={colors[metric]}
            fill="none"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      ))}
    </svg>
  );
}
function Chart({
  points,
  minutes,
  enabled,
  windowMs,
}: {
  points: Point[];
  minutes: number;
  enabled: Metric[];
  windowMs: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | null>(null);
  const theme = useMonitor((s) => s.appearance);
  useLayoutEffect(() => {
    const c = init(ref.current!);
    chart.current = c;
    const resize = new ResizeObserver(() => c.resize());
    resize.observe(ref.current!);
    return () => {
      resize.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const muted = css.getPropertyValue("--muted"),
      text = css.getPropertyValue("--text"),
      edge = css.getPropertyValue("--line");
    // Match series() even when the available history is shorter than the window.
    const end = points.at(-1)!.t;
    const columns = enabled.map((m) => series(points, m, minutes));
    const indices = plotIndices(columns, minutes);
    chart.current?.setOption(
      {
        animation: false,
        grid: { top: 12, left: 40, right: 16, bottom: 28 },
        tooltip: {
          trigger: "axis",
          confine: true,
          renderMode: "richText",
          backgroundColor: css.getPropertyValue("--panel"),
          textStyle: { color: text, fontSize: 12 },
          borderColor: edge,
          axisPointer: { lineStyle: { color: muted } },
        },
        xAxis: {
          type: "time",
          min: end - minutes * 60000,
          max: end,
          boundaryGap: false,
          axisLine: { show: false },
          axisTick: { show: false },
          splitNumber: 5,
          axisLabel: {
            color: muted,
            fontSize: 11,
            hideOverlap: true,
            formatter: (t: number) =>
              minutes >= 180 ? clock(t).slice(0, 5) : clock(t),
            showMinLabel: false,
            showMaxLabel: false,
          },
        },
        yAxis: {
          type: "value",
          min: 0,
          max: 100,
          interval: 25,
          axisLabel: { color: muted, fontSize: 11, formatter: "{value}%" },
          splitLine: { lineStyle: { type: "dashed", color: edge } },
        },
        series: enabled.map((m, index) => {
          const samples = columns[index];
          const data = windowMs
            ? smoothSeries(samples, windowMs, indices)
            : indices
              ? indices.map((i) => samples[i])
              : samples;
          const links = windowMs ? gapLinks(data, minutes) : [];
          const latest = samples.at(-1);
          return {
            type: "line",
            name: labels[m],
            smooth: windowMs ? 0.3 : false,
            smoothMonotone: "x",
            connectNulls: false,
            showSymbol: samples.length < 2,
            symbol: "circle",
            symbolSize: 5,
            data,
            markLine: links.length
              ? {
                  silent: true,
                  symbol: "none",
                  label: { show: false },
                  lineStyle: {
                    color: colors[m],
                    type: [3, 3],
                    width: 1.5,
                    opacity: 0.7,
                  },
                  data: links,
                }
              : undefined,
            markPoint:
              windowMs && latest && latest[1] != null && samples.length > 1
                ? {
                    silent: true,
                    symbol: "circle",
                    symbolSize: 6,
                    label: { show: false },
                    itemStyle: { color: colors[m] },
                    data: [{ coord: latest }],
                  }
                : undefined,
            encode: { x: 0, y: 1, tooltip: windowMs ? 2 : 1 },
            itemStyle: { color: colors[m] },
            lineStyle: { width: 2 },
            areaStyle: {
              color: new graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: colors[m] + "24" },
                { offset: 1, color: colors[m] + "00" },
              ]),
            },
            tooltip: {
              valueFormatter: (v: number) =>
                v == null ? "—" : v.toFixed(2) + "%",
            },
          };
        }),
      },
      { notMerge: true },
    );
  }, [points, minutes, enabled, theme, windowMs]);
  return <div className="chart" ref={ref} />;
}
function TrendSlider({
  label,
  range,
  value,
  text,
  disabled,
  title,
  onChange,
}: {
  label: string;
  range: typeof durationRange;
  value: number;
  text: string;
  disabled?: boolean;
  title?: string;
  onChange: (n: number) => void;
}) {
  const percent = (100 * (value - range.min)) / (range.max - range.min);

  return (
    <>
      <input
        type="range"
        {...range}
        value={value}
        disabled={disabled}
        title={title}
        aria-label={label}
        aria-valuetext={text}
        style={{ backgroundSize: percent + "% 4px, 100% 4px" }}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
      />
      <span className="range-value" title={title}>
        {text}
      </span>
    </>
  );
}
export const Trends = memo(function Trends({
  points,
  full = false,
}: {
  points: Point[];
  full?: boolean;
}) {
  const minutes = useMonitor((s) => s.trendMinutes);
  const enabled = useMonitor((s) => s.trendMetrics);
  const smoothing = useMonitor((s) => s.smoothing);
  const strength = useMonitor((s) => s.smoothingStrength);
  const windowMs = smoothingWindowMs(minutes, strength);
  const interval = useMonitor(
    (s) => s.hosts.find((h) => h.host === s.selected)?.interval,
  );
  const minimum =
    interval && windowMs < 2 * interval * 1000
      ? `按当前采样间隔，最少 3 点覆盖约 ${2 * interval} 秒。`
      : "";
  const hint = `平滑强度 ${strength}% · 目标窗口 ${formatWindow(windowMs)}。${minimum}虚线表示短暂缺测，末端圆点为最新实测值。`;
  const chartMinutes = useDeferredValue(minutes);
  const chartWindow = useDeferredValue(smoothing ? windowMs : 0);
  return (
    <section className={"panel trends " + (full ? "full" : "")}>
      <div className="flex items-center justify-between gap-2">
        <h2>
          <Activity />
          资源趋势
        </h2>
        <div className="legend flex flex-wrap items-center gap-x-4 gap-y-1">
          {metrics.map((m) => (
            <button
              key={m}
              aria-pressed={enabled.includes(m)}
              onClick={() => toggleTrendMetric(m)}
            >
              <i style={{ background: colors[m] }} />
              {labels[m]}
            </button>
          ))}
        </div>
      </div>
      <div className="trend-controls">
        <div
          className="trend-range"
          title="最近 1 分钟至 24 小时。前 1 小时每格 1 分钟，之后逐步加大间隔。"
        >
          <span className="range-label">
            <Clock3 size={14} />
            显示范围
          </span>
          <TrendSlider
            label="显示范围"
            range={durationRange}
            value={trendDurations.indexOf(minutes) + 1}
            text={formatDuration(minutes)}
            onChange={(index) => setTrendMinutes(trendDurations[index - 1])}
          />
        </div>
        <div className="trend-range">
          <button
            className="smoothing"
            aria-pressed={smoothing}
            aria-label="平滑"
            title={smoothing ? hint + "点击关闭平滑。" : "点击开启自适应平滑"}
            onClick={() => setSmoothing(!smoothing)}
          >
            <Spline size={14} />
            平滑强度
          </button>
          <TrendSlider
            label="平滑强度"
            title={hint}
            range={strengthRange}
            disabled={!smoothing}
            value={smoothingStrengths.indexOf(strength) + 1}
            text={strength + "%"}
            onChange={(index) =>
              setSmoothingStrength(smoothingStrengths[index - 1])
            }
          />
        </div>
      </div>
      {points.length ? (
        <Chart
          points={points}
          minutes={chartMinutes}
          enabled={enabled}
          windowMs={chartWindow}
        />
      ) : (
        <div className="empty">等待历史数据</div>
      )}
    </section>
  );
});
