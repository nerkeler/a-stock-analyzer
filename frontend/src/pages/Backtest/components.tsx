// =============================================================================
// Backtest — Sub-components
// =============================================================================

import { useState, useEffect, useCallback, useRef } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import CodeMirror from '@uiw/react-codemirror';
import { json } from '@codemirror/lang-json';
import { EditorView, lineNumbers } from '@codemirror/view';
import { Modal } from 'antd';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  submitBacktest, getBacktestHistory, deleteBacktestHistory,
  getStrategies, createStrategy, updateStrategy, deleteStrategy, setDefaultStrategy, searchStock, syncBacktestData,
  type TradeRecord, type StrategyDSL, type BacktestHistoryItem, type StrategyPoolItem, type StockSearchResult,
} from '../../services/backtest';
import { fmtPct } from './utils';


export function EquityChart(props: {
  data: { dates: string[]; equity: number[] };
  benchmark: number[];
  drawdown: number[];
  ohlcv?: { open: number; high: number; low: number; close: number; volume: number }[];
  trades?: { trade_date: string; direction: string; price: number; signal_type: string }[];
  indicators?: {
    ma5?: number[]; ma10?: number[]; ma20?: number[]; ma30?: number[]; ma60?: number[];
    ema12?: number[]; ema26?: number[];
    macd_dif?: number[]; macd_dea?: number[]; macd_hist?: number[];
    rsi?: number[];
    kdj_k?: number[]; kdj_d?: number[]; kdj_j?: number[];
    wr?: number[];
    cci?: number[];
    roc?: number[];
    boll_upper?: number[]; boll_mid?: number[]; boll_lower?: number[];
    atr?: number[]; adx?: number[];
    obv?: number[];
    dmi_plus?: number[]; dmi_minus?: number[]; dmi_adx?: number[];
    vol_ma5?: number[]; vol_ma20?: number[];
  };
}) {
  const { data, benchmark, ohlcv, trades = [], indicators } = props;
  const containerKlineRef = useRef<HTMLDivElement>(null);
  const containerVolRef = useRef<HTMLDivElement>(null);
  const containerIndRef = useRef<HTMLDivElement>(null);
  const containerEqRef = useRef<HTMLDivElement>(null);
  const chartKlineRef = useRef<any>(null);
  const chartVolRef = useRef<any>(null);
  const chartIndRef = useRef<any>(null);
  const chartEqRef = useRef<any>(null);
  const seriesRef = useRef<Record<string, any>>({});
  const [indTab, setIndTab] = useState<'macd' | 'kdj' | 'rsi'>('macd');

  const validOhlcv = (ohlcv || []).filter(o => o && o.open != null && o.high != null && o.low != null && o.close != null);
  const hasOhlcv = validOhlcv.length > 0;

  const isDark = typeof window !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
  const bgColor = isDark ? '#1a1a2e' : '#ffffff';
  const textColor = isDark ? '#a0a0a0' : '#5f5f5f';
  const gridColor = isDark ? '#2d2d3a' : '#e8e8e8';

  const buyMarkers = trades.filter(t => t.direction === 'BUY').map(t => ({
    time: t.trade_date as any,
    position: 'belowBar' as const,
    color: '#34a853',
    shape: 'arrowUp' as const,
    text: 'B ' + t.price.toFixed(2),
    tooltip: `买入 @ ¥${t.price.toFixed(2)} · ${t.signal_type ?? ''}`,
  }));
  const sellMarkers = trades.filter(t => t.direction === 'SELL').map(t => ({
    time: t.trade_date as any,
    position: 'aboveBar' as const,
    color: '#ea4335',
    shape: 'arrowDown' as const,
    text: 'S ' + t.price.toFixed(2),
    tooltip: `卖出 @ ¥${t.price.toFixed(2)} · PnL ¥${(t as any).pnl?.toFixed(0) ?? 0} · ${t.signal_type ?? ''}`,
  }));

  // ── Chart 1: K线 + MA均线 ──────────────────────────────────────────────────
  useEffect(() => {
    if (!containerKlineRef.current || !hasOhlcv) return;

    import('lightweight-charts').then((mod) => {
      const { createChart, ColorType, CandlestickSeries, LineSeries, createSeriesMarkers } = mod;

      const chart = createChart(containerKlineRef.current!, {
        layout: { background: { type: ColorType.Solid, color: bgColor }, textColor },
        grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
        crosshair: {
          mode: 0 as const,
          vertLine: { color: '#555', labelBackgroundColor: '#333' },
          horzLine: { color: '#555', labelBackgroundColor: '#333' },
        },
        rightPriceScale: { borderColor: gridColor },
        timeScale: {
          borderColor: gridColor,
          rightOffset: 5,
          tickMarkFormatter: (time: any) => {
            const d = new Date(time);
            return `${d.getMonth() + 1}/${d.getDate()}`;
          },
        },
        handleScale: { mouseWheel: true, pinch: true },
        handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
        width: containerKlineRef.current!.clientWidth || 800,
        height: 390,
      });

      // Y轴固定区间（整个数据范围，上下各留8%边距）
      chart.priceScale('right').applyOptions({
        autoScale: false,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      });

      // Candlestick
      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#ef5350', downColor: '#26a69a',
        borderUpColor: '#ef5350', borderDownColor: '#26a69a',
        wickUpColor: '#ef5350', wickDownColor: '#26a69a',
        priceLineVisible: false, lastValueVisible: false,
      });
      candleSeries.setData(validOhlcv.map((o: any, i: number) => ({
        time: data.dates[i] as any,
        open: o.open, high: o.high, low: o.low, close: o.close,
      })));

      // MA5（过滤掉0/null无效值）
      if (indicators?.ma5 && indicators.ma5.length === validOhlcv.length) {
        const ma5Data = validOhlcv.map((_: any, i: number) => ({ time: data.dates[i] as any, value: indicators.ma5![i] })).filter(d => d.value != null && d.value !== 0);
        if (ma5Data.length > 0) {
          const ma5Series = chart.addSeries(LineSeries, {
            color: '#ff9800', lineWidth: 1,
            priceLineVisible: false, lastValueVisible: false,
          });
          ma5Series.setData(ma5Data as any);
          seriesRef.current.ma5 = ma5Series;
        }
      }

      // MA10（过滤掉0/null无效值）
      if (indicators?.ma10 && indicators.ma10.length === validOhlcv.length) {
        const ma10Data = validOhlcv.map((_: any, i: number) => ({ time: data.dates[i] as any, value: indicators.ma10![i] })).filter(d => d.value != null && d.value !== 0);
        if (ma10Data.length > 0) {
          const ma10Series = chart.addSeries(LineSeries, {
            color: '#9c27b0', lineWidth: 1,
            priceLineVisible: false, lastValueVisible: false,
          });
          ma10Series.setData(ma10Data as any);
          seriesRef.current.ma10 = ma10Series;
        }
      }

      // MA20（过滤掉0/null无效值）
      if (indicators?.ma20 && indicators.ma20.length === validOhlcv.length) {
        const ma20Data = validOhlcv.map((_: any, i: number) => ({ time: data.dates[i] as any, value: indicators.ma20![i] })).filter(d => d.value != null && d.value !== 0);
        if (ma20Data.length > 0) {
          const ma20Series = chart.addSeries(LineSeries, {
            color: '#2196f3', lineWidth: 1,
            priceLineVisible: false, lastValueVisible: false,
          });
          ma20Series.setData(ma20Data as any);
          seriesRef.current.ma20 = ma20Series;
        }
      }

      // 买卖点
      if (buyMarkers.length || sellMarkers.length) {
        const markerPlugin = createSeriesMarkers(candleSeries, [...buyMarkers, ...sellMarkers] as any);
        seriesRef.current.markers = markerPlugin;
      }

      seriesRef.current.candle = candleSeries;
      chartKlineRef.current = chart;

      chart.timeScale().fitContent();

      const ro = new ResizeObserver(entries => {
        if (!entries[0] || !chartKlineRef.current) return;
        chartKlineRef.current.applyOptions({ width: entries[0].contentRect.width });
      });
      ro.observe(containerKlineRef.current!);

      return () => {
        ro.disconnect();
        chart.remove();
        chartKlineRef.current = null;
      };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOhlcv]);

  // ── Chart 2: 成交量 + VolMA ─────────────────────────────────────────────────
  useEffect(() => {
    if (!containerVolRef.current || !hasOhlcv) return;

    import('lightweight-charts').then((mod) => {
      const { createChart, ColorType, HistogramSeries } = mod;

      const chart = createChart(containerVolRef.current!, {
        layout: { background: { type: ColorType.Solid, color: bgColor }, textColor },
        grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
        crosshair: { mode: 0 as const, vertLine: { color: '#555', labelBackgroundColor: '#333' }, horzLine: { color: '#555', labelBackgroundColor: '#333' } },
        rightPriceScale: { borderColor: gridColor },
        timeScale: { borderColor: gridColor, rightOffset: 5, visible: false },
        handleScale: false, handleScroll: false,
        width: containerVolRef.current!.clientWidth || 800,
        height: 90,
      });

      const volSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'vol',
      });
      volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.0, bottom: 0 } });
      volSeries.setData(validOhlcv.map((o: any, i: number) => ({
        time: data.dates[i] as any,
        value: o.volume || 0,
        color: o.close >= o.open ? 'rgba(239,83,80,0.5)' : 'rgba(38,166,154,0.5)',
      })));

      seriesRef.current.vol = volSeries;
      chartVolRef.current = chart;

      // 同步 timeScale
      const topChart = chartKlineRef.current;
      if (topChart) {
        const handler = (range: any) => { if (range) chart.timeScale().setVisibleLogicalRange(range); };
        topChart.timeScale().subscribeVisibleLogicalRangeChange(handler);
        return () => {
          topChart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
          chart.remove();
          chartVolRef.current = null;
        };
      }

      return () => { chart.remove(); chartVolRef.current = null; };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOhlcv]);

  // ── Chart 3: 指标面板（MACD + RSI）────────────────────────────────────────────
  useEffect(() => {
    if (!containerIndRef.current || !hasOhlcv || !indicators) return;

    import('lightweight-charts').then((mod) => {
      const { createChart, ColorType, HistogramSeries, LineSeries } = mod;

      const chart = createChart(containerIndRef.current!, {
        layout: { background: { type: ColorType.Solid, color: bgColor }, textColor },
        grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
        crosshair: { mode: 0 as const, vertLine: { color: '#555', labelBackgroundColor: '#333' }, horzLine: { color: '#555', labelBackgroundColor: '#333' } },
        rightPriceScale: { borderColor: gridColor },
        timeScale: { borderColor: gridColor, rightOffset: 5, visible: false },
        handleScale: false, handleScroll: false,
        width: containerIndRef.current!.clientWidth || 800,
        height: 120,
      });

      // 根据 indTab 渲染 MACD / KDJ / RSI
      if (indTab === 'macd' && indicators.macd_dif) {
        const difSeries = chart.addSeries(LineSeries, {
          color: '#2196f3', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        });
        difSeries.setData(validOhlcv.map((_: any, i: number) => ({
          time: data.dates[i] as any, value: indicators.macd_dif![i] ?? 0,
        })));

        const deaSeries = chart.addSeries(LineSeries, {
          color: '#ff9800', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        });
        deaSeries.setData(validOhlcv.map((_: any, i: number) => ({
          time: data.dates[i] as any, value: indicators.macd_dea![i] ?? 0,
        })));

        const histSeries = chart.addSeries(HistogramSeries, {
          priceScaleId: 'hist',
          priceFormat: { type: 'custom', formatter: (p: number) => p.toFixed(3) },
        });
        histSeries.priceScale().applyOptions({ scaleMargins: { top: 0.7, bottom: 0 } });
        histSeries.setData(validOhlcv.map((_: any, i: number) => ({
          time: data.dates[i] as any,
          value: indicators.macd_hist![i] ?? 0,
          color: (indicators.macd_hist![i] ?? 0) >= 0 ? 'rgba(239,83,80,0.7)' : 'rgba(38,166,154,0.7)',
        })));
      }

      if (indTab === 'kdj' && indicators.kdj_k) {
        const kSeries = chart.addSeries(LineSeries, {
          color: '#2196f3', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        });
        kSeries.setData(validOhlcv.map((_: any, i: number) => ({
          time: data.dates[i] as any, value: indicators.kdj_k![i] ?? 50,
        })));

        const dSeries = chart.addSeries(LineSeries, {
          color: '#ff9800', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        });
        dSeries.setData(validOhlcv.map((_: any, i: number) => ({
          time: data.dates[i] as any, value: indicators.kdj_d![i] ?? 50,
        })));

        const jSeries = chart.addSeries(LineSeries, {
          color: '#9c27b0', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        });
        jSeries.setData(validOhlcv.map((_: any, i: number) => ({
          time: data.dates[i] as any, value: indicators.kdj_j![i] ?? 50,
        })));
      }

      if (indTab === 'rsi' && indicators.rsi) {
        const rsiSeries = chart.addSeries(LineSeries, {
          color: '#ef5350', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
        });
        rsiSeries.setData(validOhlcv.map((_: any, i: number) => ({
          time: data.dates[i] as any, value: indicators.rsi![i] ?? 50,
        })));
      }

      chartIndRef.current = chart;

      // 同步 timeScale
      const topChart = chartKlineRef.current;
      if (topChart) {
        const handler = (range: any) => { if (range) chart.timeScale().setVisibleLogicalRange(range); };
        topChart.timeScale().subscribeVisibleLogicalRangeChange(handler);
        return () => {
          topChart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
          chart.remove();
          chartIndRef.current = null;
        };
      }

      return () => { chart.remove(); chartIndRef.current = null; };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOhlcv, indicators]);

  // ── Chart 4: 净值曲线 + 基准 ─────────────────────────────────────────────────
  useEffect(() => {
    if (!containerEqRef.current) return;

    import('lightweight-charts').then((mod) => {
      const { createChart, ColorType, LineSeries } = mod;

      const chart = createChart(containerEqRef.current!, {
        layout: { background: { type: ColorType.Solid, color: bgColor }, textColor },
        grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
        crosshair: {
          mode: 0 as const,
          vertLine: { color: '#555', labelBackgroundColor: '#333' },
          horzLine: { color: '#555', labelBackgroundColor: '#333' },
        },
        rightPriceScale: { borderColor: gridColor, scaleMargins: { top: 0.1, bottom: 0.1 } },
        timeScale: { borderColor: gridColor, rightOffset: 5, tickMarkFormatter: (time: any) => { const d = new Date(time); return `${d.getMonth() + 1}/${d.getDate()}`; } },
        handleScale: false, handleScroll: false,
        width: containerEqRef.current!.clientWidth || 800,
        height: hasOhlcv ? 200 : 500,
      });

      // 净值归一化：起点=100，相对涨幅%
      const baseEquity = data.equity[0] ?? 100;
      const normEquity = data.equity.map((v: number) => (v / baseEquity) * 100);

      const equitySeries = chart.addSeries(LineSeries, {
        color: '#d4380d', lineWidth: 2,
        priceLineVisible: false, lastValueVisible: true,
        crosshairMarkerVisible: true, crosshairMarkerRadius: 3,
      });
      equitySeries.setData(normEquity.map((v: number, i: number) => ({
        time: data.dates[i] as any, value: v,
      })));
      // 归一化后起点恒为 100，作为参考基准线
      equitySeries.createPriceLine({ price: 100, color: '#bbb', lineStyle: 2, lineWidth: 1 });
      equitySeries.applyOptions({
        priceFormat: { type: 'custom', formatter: (p: number) => (p >= 10000 ? (p / 10000).toFixed(1) + 'w' : p.toFixed(2)) },
      });

      // 动态 Y 轴固定区间（autoScale=false），让小幅涨跌清晰可见
      chart.priceScale('right').applyOptions({
        autoScale: false,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      });

      if (benchmark.length > 0) {
        const baseBench = benchmark[0] ?? 1;
        const normBench = benchmark.map((b: number) => (b / baseBench) * 100);
        const benchSeries = chart.addSeries(LineSeries, {
          color: '#9e9e9e', lineWidth: 1, lineStyle: 2,
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
        });
        benchSeries.setData(normBench.map((b: number, i: number) => ({
          time: data.dates[i] as any, value: b,
        })));
        seriesRef.current.benchmark = benchSeries;
      }

      seriesRef.current.equity = equitySeries;
      chartEqRef.current = chart;

      const topChart = chartKlineRef.current;
      const handler = (range: any) => { if (range) chart.timeScale().setVisibleLogicalRange(range); };
      if (topChart) {
        topChart.timeScale().subscribeVisibleLogicalRangeChange(handler);
      }

      return () => {
        if (topChart) topChart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
        chart.remove();
        chartEqRef.current = null;
      };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOhlcv]);

  const handleDownload = () => {
    const charts = [chartKlineRef, chartVolRef, chartIndRef, chartEqRef].filter(r => r.current).map(r => r.current!.takeScreenshot());
    if (charts.length === 0) return;
    const canvas = document.createElement('canvas');
    const scale = 2;
    canvas.width = Math.max(...charts.map(c => c.width));
    let totalH = 0;
    charts.forEach(c => { totalH += c.height; });
    canvas.height = totalH;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    let y = 0;
    charts.forEach(c => { ctx.drawImage(c, 0, y); y += c.height; });
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'backtest_chart.png';
    a.click();
  };

  return (
    <div style={{ width: '100%', position: 'relative' }}>
      {/* Chart 1: K线 + MA */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '4px 16px 2px', background: bgColor, borderBottom: 'none', gap: 12, fontSize: 11 }}>
        <span style={{ fontWeight: 700, fontSize: 12, color: textColor }}>K线 / 均线</span>
        {indicators?.ma5 && <span style={{ color: '#ff9800', fontWeight: 600 }}>MA5</span>}
        {indicators?.ma10 && <span style={{ color: '#9c27b0', fontWeight: 600 }}>MA10</span>}
        {indicators?.ma20 && <span style={{ color: '#2196f3', fontWeight: 600 }}>MA20</span>}
      </div>
      <div ref={containerKlineRef} style={{ width: '100%', height: 390, borderRadius: '8px 8px 0 0', overflow: 'hidden' }} />

      {/* Chart 2: 成交量 */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '2px 16px', background: bgColor, borderTop: '1px solid ' + gridColor, gap: 8, fontSize: 11 }}>
        <span style={{ color: textColor }}>成交量</span>
      </div>
      <div ref={containerVolRef} style={{ width: '100%', height: 90, overflow: 'hidden' }} />

      {/* Chart 3: 指标面板 tab */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '2px 8px', background: bgColor, borderTop: '1px solid ' + gridColor, gap: 4 }}>
        {(['macd', 'kdj', 'rsi'] as const).map(tab => (
          <button key={tab} onClick={() => { setIndTab(tab); }}
            style={{
              background: indTab === tab ? (isDark ? '#2d2d3a' : '#e8e8e8') : 'transparent',
              border: 'none', borderRadius: 4, cursor: 'pointer',
              padding: '2px 10px', fontSize: 11,
              color: indTab === tab ? (isDark ? '#fff' : '#333') : '#888',
              fontWeight: indTab === tab ? 600 : 400,
            }}>
            {tab.toUpperCase()}
          </button>
        ))}
      </div>
      <div ref={containerIndRef} style={{ width: '100%', height: 120, overflow: 'hidden' }} />

      {/* Chart 4: 净值 */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '2px 16px', background: bgColor, borderTop: '1px solid ' + gridColor, gap: 12, fontSize: 11 }}>
        <span style={{ color: textColor }}>净值</span>
        <span style={{ color: '#d4380d', fontWeight: 600 }}>● 策略</span>
        <span style={{ color: '#9e9e9e' }}>-- 基准</span>
      </div>
      <div ref={containerEqRef} style={{ width: '100%', height: hasOhlcv ? 200 : 500, borderRadius: '0 0 8px 8px', overflow: 'hidden' }} />

      <button onClick={handleDownload} title="下载图表 PNG"
        style={{ position: 'absolute', top: 4, right: 16, zIndex: 10, background: 'rgba(255,255,255,0.9)', border: '1px solid #d0d0d0', borderRadius: 6, cursor: 'pointer', padding: '4px 10px', fontSize: 11, color: '#5f6368' }}>
        📥 下载
      </button>
    </div>
  );
}
// =============================================================================
// 子组件：交易明细表
// =============================================================================


export function TradesTable({ trades, onRowClick }: { trades: TradeRecord[]; onRowClick?: (t: TradeRecord) => void }) {
  const [sortKey, setSortKey] = useState<keyof TradeRecord>('trade_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const handleSort = (key: keyof TradeRecord) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('desc'); }
  };

  const sorted = [...trades].sort((a, b) => {
    const av = a[sortKey] ?? '';
    const bv = b[sortKey] ?? '';
    const cmp = av < bv ? -1 : av > bv ? 1 : 0;
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const SortIcon = ({ col }: { col: keyof TradeRecord }) => (
    sortKey === col ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''
  );

  const colStyle = (col: keyof TradeRecord) => ({
    padding: '5px 8px', textAlign: 'right' as const, fontFamily: 'monospace',
    cursor: 'pointer', userSelect: 'none' as const,
    color: sortKey === col ? '#1a73e8' : '#5f6368',
  });

  return (
    <div style={{ overflowX: 'auto', maxHeight: 320, overflowY: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead style={{ position: 'sticky', top: 0, background: '#f8f9fa', zIndex: 1 }}>
          <tr>
            {([
              ['trade_date', '日期'],
              ['code', '代码'],
              ['direction', '方向'],
              ['price', '价格'],
              ['quantity', '数量'],
              ['amount', '金额'],
              ['pnl', '盈亏'],
              ['holding_days', '持仓天数'],
              ['limit_up_rejected', '状态'],
            ] as [keyof TradeRecord, string][]).map(([col, label]) => (
              <th key={col} style={{ ...colStyle(col), padding: '6px 8px', fontWeight: 600, borderBottom: '2px solid #e0e0e0', whiteSpace: 'nowrap' }}
                onClick={() => handleSort(col)}>
                {label}{SortIcon({ col })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((t, i) => (
            <tr key={i} style={{ background: t.limit_up_rejected || t.limit_down_rejected ? '#fff3e0' : i % 2 === 0 ? '#fff' : '#fafafa', color: t.limit_up_rejected || t.limit_down_rejected ? '#e65100' : '#202124', cursor: 'pointer' }}
              onClick={() => onRowClick?.(t)}>
              <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace' }}>{t.trade_date}</td>
              <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace' }}>{t.code}</td>
              <td style={{ padding: '5px 8px', textAlign: 'right' }}><span style={{ color: t.direction === 'BUY' ? '#34a853' : '#ea4335', fontWeight: 700 }}>{t.direction}</span></td>
              <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace' }}>{t.price?.toFixed(3) ?? '—'}</td>
              <td style={{ padding: '5px 8px', textAlign: 'right' }}>{t.quantity ?? 0}</td>
              <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace' }}>{((t.amount ?? 0) / 1e4).toFixed(1)}万</td>
              <td style={{ padding: '5px 8px', textAlign: 'right', color: (t.pnl ?? 0) >= 0 ? '#34a853' : '#ea4335', fontFamily: 'monospace' }}>{(t.pnl ?? 0) >= 0 ? '+' : ''}{(t.pnl ?? 0).toFixed(0)}</td>
              <td style={{ padding: '5px 8px', textAlign: 'right' }}>{t.holding_days ?? 0}</td>
              <td style={{ padding: '5px 8px', textAlign: 'right' }}>
                {t.limit_up_rejected ? '🔴涨停拒绝' : t.limit_down_rejected ? '🔴跌停拒绝' : t.limit_up_holded ? '🔴涨停持仓' : '✅'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// =============================================================================
// 子组件：月度热力图
// =============================================================================


export function MonthlyHeatmap({ data }: { data: { year: number; month: number; return_pct: number }[] }) {
  if (!data || data.length === 0) return null;
  const years = [...new Set(data.map(d => d.year))].sort();
  const monthNames = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];
  const matrix: number[][] = [];
  for (const y of years) matrix.push(Array.from({ length: 12 }, (_, m) => { const f = data.find(d => d.year === y && d.month === m + 1); return f ? f.return_pct : 0; }));
  const option: EChartsOption = {
    tooltip: { formatter: (p: any) => `${years[p.seriesIndex]}年 ${monthNames[p.dataIndex]}<br/><b style="color:${p.value >= 0 ? '#34a853' : '#ea4335'}">${p.value.toFixed(2)}%</b>` },
    legend: { show: false }, grid: { left: 60, right: 20, top: 10, bottom: 50 },
    xAxis: { type: 'category', data: monthNames, axisLabel: { fontSize: 10 } },
    yAxis: { type: 'category', data: years.map(String), axisLabel: { fontSize: 10 } },
    visualMap: { min: -20, max: 20, calculable: false, orient: 'horizontal', left: 'center', bottom: 5,
      inRange: { color: ['#ea4335', '#fbbc04', '#fff', '#34a853', '#0d652d'] } },
    series: [{ type: 'heatmap', data: matrix.flatMap((row, yi) => row.map((val, xi) => [xi, yi, val] as [number, number, number])),
        label: { show: true, fontSize: 9, formatter: (p: any) => `${p.data[2].toFixed(0)}%` },
        itemStyle: { borderColor: '#fff', borderWidth: 1, borderRadius: 2 } }],
  };
  return <div style={{ width: '100%', height: 160 }}><ReactECharts option={option} style={{ height: '100%' }} opts={{ renderer: 'canvas' }} /></div>;
}

// =============================================================================
// 子组件：历史记录列表
// =============================================================================


export function HistoryPanel({ onSelect }: { onSelect: (taskId: string, status: string) => void }) {
  const [items, setItems] = useState<BacktestHistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const LIMIT = 20;

  const handleDelete = async (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    Modal.confirm({
      title: '删除确认',
      content: '确定删除这条回测记录？此操作不可恢复。',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          await deleteBacktestHistory(taskId);
          setItems(prev => prev.filter(i => i.task_id !== taskId));
          setTotal(prev => prev - 1);
        } catch (err) {
          console.error(err);
        }
      },
    });
  };

  const load = useCallback(async (p: number) => {
    setLoading(true);
    try {
      const res = await getBacktestHistory(p, LIMIT);
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
      setPage(p);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(1); }, [load]);

  // 客户端筛选（搜索 + 状态下拉）
  const filtered = items.filter(item => {
    const q = search.toLowerCase();
    const matchSearch = !q || item.strategy_name.toLowerCase().includes(q) || item.task_id.includes(q) || (item.universe || '').toLowerCase().includes(q);
    const matchStatus = statusFilter === 'all' || item.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const totalPages = Math.ceil(total / LIMIT);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 搜索 + 状态筛选 */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 搜索策略名称或任务ID..."
          style={{ flex: 1, minWidth: 160, padding: '7px 12px', border: '1px solid #d0d0d0', borderRadius: 8, fontSize: 13, outline: 'none' }} />
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          style={{ padding: '7px 10px', border: '1px solid #d0d0d0', borderRadius: 8, fontSize: 13, outline: 'none', background: '#fff' }}>
          <option value="all">全部状态</option>
          <option value="completed">✅ 完成</option>
          <option value="failed">❌ 失败</option>
          <option value="running">⏳ 进行中</option>
          <option value="cancelled">🚫 已取消</option>
        </select>
      </div>
      <div style={{ fontSize: 13, color: '#5f6368' }}>共 {total} 条记录{filtered.length !== items.length ? `，显示 ${filtered.length} 条` : ''}</div>

      {loading && items.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#9e9e9e' }}>加载中...</div>
      ) : filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#9e9e9e' }}>暂无匹配的记录</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {filtered.map(item => (
            <div
              key={item.task_id}
              onClick={() => onSelect(item.task_id, item.status)}
              style={{
                background: '#fff', border: '1px solid #e0e0e0', borderRadius: 8,
                padding: '12px 14px', cursor: 'pointer',
                transition: 'box-shadow 0.15s, border-color 0.15s',
              }}
              onMouseEnter={e => { (e.currentTarget as HTMLElement).style.boxShadow = '0 2px 8px rgba(26,115,232,0.2)'; (e.currentTarget as HTMLElement).style.borderColor = '#1a73e8'; }}
              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.boxShadow = 'none'; (e.currentTarget as HTMLElement).style.borderColor = '#e0e0e0'; }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: 14, color: '#202124' }}>{item.strategy_name}</span>
                  <span style={{ fontSize: 11, background: item.status === 'completed' ? '#e6f4ea' : item.status === 'failed' ? '#fce8e6' : (item.status as string) === 'cancelled' ? '#f3f3f3' : '#e8f0fe', color: item.status === 'completed' ? '#1e8e3e' : item.status === 'failed' ? '#d93025' : (item.status as string) === 'cancelled' ? '#9e9e9e' : '#1a73e8', padding: '1px 6px', borderRadius: 4 }}>
                    {item.status === 'completed' ? '✅完成' : item.status === 'failed' ? '❌失败' : (item.status as string) === 'cancelled' ? '🚫已取消' : '⏳进行中'}
                  </span>
                  <span style={{ fontSize: 11, color: '#5f6368' }}>{item.universe}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, color: '#9e9e9e' }}>{item.started_at ? item.started_at.slice(0, 16) : ''}</span>
                  <button onClick={(e) => handleDelete(e, item.task_id)}
                    title="删除此记录"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#d93025', fontSize: 14, lineHeight: 1, padding: '2px 4px', borderRadius: 3 }}>
                    🗑
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
                <span style={{ color: (item.total_return ?? 0) >= 0 ? '#34a853' : '#ea4335' }}>收益: {fmtPct(item.total_return)}</span>
                <span style={{ color: '#5f6368' }}>夏普: {(item.sharpe_ratio ?? 0).toFixed(2)}</span>
                <span style={{ color: '#5f6368' }}>交易: {item.total_trades ?? 0}笔</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 8 }}>
          <button onClick={() => load(page - 1)} disabled={page <= 1} style={{ padding: '4px 12px', border: '1px solid #d0d0d0', borderRadius: 4, background: '#fff', cursor: page <= 1 ? 'not-allowed' : 'pointer', color: page <= 1 ? '#ccc' : '#1a73e8' }}>上一页</button>
          <span style={{ fontSize: 12, color: '#5f6368', lineHeight: '32px' }}>第 {page} / {totalPages} 页，共 {total} 条</span>
          <button onClick={() => load(page + 1)} disabled={page >= totalPages} style={{ padding: '4px 12px', border: '1px solid #d0d0d0', borderRadius: 4, background: '#fff', cursor: page >= totalPages ? 'not-allowed' : 'pointer', color: page >= totalPages ? '#ccc' : '#1a73e8' }}>下一页</button>
        </div>
      )}
    </div>
  );
}

// =============================================================================
// 子组件：策略池管理
// =============================================================================


export function StrategyPoolPanel(
  { onGotoQuick, onRun, onStrategySync }:
  { onGotoQuick?: () => void; onRun?: (json: string) => void; onStrategySync?: (json: string) => void }
) {
  // onGotoQuick used internally by StrategyPoolPanel (unused in BacktestPage scope)
  void onGotoQuick;
  const [strategies, setStrategies] = useState<StrategyPoolItem[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<StrategyPoolItem | null | undefined>(undefined); // null = new, undefined = nothing
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editJson, setEditJson] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [newCount, setNewCount] = useState(1);
  const [toast, setToast] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const isNew = selected === null || (selected?.id ?? '').startsWith('__unsaved__');
  const isMac = typeof navigator !== 'undefined' && navigator.platform.toUpperCase().indexOf('MAC') >= 0;
  // ── 移动端检测 ───────────────────────────────────────────────────────
  const [isMobile] = useState(typeof window !== 'undefined' ? window.innerWidth < 768 : false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const openDrawer = () => { setDrawerOpen(true); };
  const closeDrawer = () => { setDrawerOpen(false); };
  // ── toast 提示 ──────────────────────────────────────────────────────────
  const showToast = (msg: string, _color = '#34a853') => {
    setToast(msg);
    setTimeout(() => setToast(null), 2000);
  };
  // ── JSON 实时校验 ────────────────────────────────────────────────────────
  const handleJsonChange = (v: string) => {
    setEditJson(v);
    try {
      JSON.parse(v);
      setJsonError(null);
    } catch (e: any) {
      setJsonError(e.message.split('\n')[0]);
    }
  };
  // ── 加载列表 ────────────────────────────────────────────────────────────
  const load = useCallback(async (q = '') => {
    setLoading(true);
    try {
      const data = await getStrategies(q);
      setStrategies(data);
      if (!selected && data.length > 0) {
        const def = data.find((s: StrategyPoolItem) => s.is_default) || data[0];
        selectItem(def, data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  useEffect(() => { load(search); }, [load]);
  // ── 选中策略 ────────────────────────────────────────────────────────────
  const selectItem = (s: StrategyPoolItem, _list?: StrategyPoolItem[]) => {
    setSelected(s);
    setEditName(s.name);
    setEditDesc(s.description || '');
    const jsonStr = typeof s.strategy_json === 'string' ? s.strategy_json : JSON.stringify(s.strategy_json, null, 2);
    setEditJson(jsonStr);
    onStrategySync?.(jsonStr);
    try { JSON.parse(jsonStr); setJsonError(null); }
    catch (e: any) { setJsonError(e.message.split('\n')[0]); }
  };
  // ── 新建策略 ────────────────────────────────────────────────────────────
  const handleNew = () => {
    const name = `未命名策略${newCount}`;
    setNewCount(c => c + 1);
    // 往策略池顶部插入一条"未保存"假数据，选中它
    const unsaved: StrategyPoolItem = {
      id: `__unsaved__${Date.now()}`,
      name,
      description: '',
      strategy_json: '',
      is_default: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    setStrategies(prev => [unsaved, ...prev]);
    setSelected(unsaved);
    setEditName(name);
    setEditDesc('');
    const template = {
      meta: { name, version: '1.0.0', author: '', tags: [] },
      universe: { type: 'daily', codes: [] },
      signals: {
        lookback_period: 20,
        entry: { signal_type: 'single', conditions: [
          { type: 'price', rule: 'close_up', period: 1 },
        ]},
        exit: { signal_type: 'single', conditions: [
          { type: 'price', rule: 'close_down', period: 1 },
        ]},
      },
      execution: { entry_execute: 'next_open', exit_execute: 'next_open', slippage: 0.001, commission: { stamp_tax: 0.001, brokerage: 0.0003, min_brokerage: 5 }, price_limit_mode: 'strict' },
      risk_control: { max_positions: 5, max_position_pct: 0.2, max_drawdown_pct: 0.15 },
      start_date: '2025-01-01', end_date: '2026-05-01',
    };
    setEditJson(JSON.stringify(template, null, 4));
    setJsonError(null);
  };
  // ── 格式化 JSON ──────────────────────────────────────────────────────
  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(editJson);
      setEditJson(JSON.stringify(parsed, null, 4));
      setJsonError(null);
    } catch (e: any) {
      setJsonError(e.message.split('\n')[0]);
    }
  };
  // ── 执行回测（从侧边栏直接运行）────────────────────────────────────────
  const handleRunSidebar = () => {
    if (jsonError) { showToast('JSON 格式错误，无法运行', '#d93025'); return; }
    if (!editJson.trim()) { showToast('策略内容为空', '#d93025'); return; }
    try {
      JSON.parse(editJson); // double-check
      onRun?.(editJson);
    } catch (e: any) {
      showToast('JSON 格式错误，无法运行', '#d93025');
    }
  };
  // ── 克隆策略 ────────────────────────────────────────────────────────────
  const handleDuplicate = () => {
    const base = isNew
      ? JSON.parse(editJson)
      : (typeof selected!.strategy_json === 'string' ? JSON.parse(selected!.strategy_json) : selected!.strategy_json);
    const name = `${editName} (副本)`;
    setSelected(null);
    setEditName(name);
    const copy = JSON.parse(JSON.stringify(base));
    copy.meta = { ...base.meta, name };
    setEditJson(JSON.stringify(copy, null, 2));
    showToast('已复制，请修改后保存', '#fbbc04');
  };
  // ── 保存 ────────────────────────────────────────────────────────────────
  const doSave = async () => {
    if (!editName.trim()) { showToast('策略名称不能为空', '#d93025'); return; }
    if (jsonError) { showToast('JSON 格式错误，请先修复', '#d93025'); return; }
    setSaving(true);
    try {
      JSON.parse(editJson);
      const payload = { name: editName, description: editDesc, strategy_json: editJson };
      if (isNew) {
        const created = await createStrategy(payload);
        showToast('策略创建成功');
        const data = await getStrategies(search);
        setStrategies(data);
        const found = data.find((s: StrategyPoolItem) => s.id === created.id);
        if (found) selectItem(found, data);
      } else {
        await updateStrategy(selected!.id, payload);
        showToast('策略已更新');
        await load(search);
      }
    } catch (e: any) {
      showToast('保存失败：' + e.message, '#d93025');
    } finally {
      setSaving(false);
    }
  };
  // ── Ctrl/Cmd+S 保存快捷键 ──────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        doSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editName, editDesc, editJson, selected, jsonError]);
  // ── 删除 ────────────────────────────────────────────────────────────────
  const handleDelete = async () => {
    if (isNew) { showToast('新建策略尚未保存，无需删除', '#fbbc04'); return; }
    if (!confirm(`确定删除策略「${editName}」？此操作不可恢复。`)) return;
    setDeleting(true);
    try {
      await deleteStrategy(selected!.id);
      setSelected(undefined);
      showToast('已删除');
      await load(search);
    } catch (e: any) {
      showToast('删除失败：' + e.message, '#d93025');
    } finally {
      setDeleting(false);
    }
  };
  // ── 设为默认 ────────────────────────────────────────────────────────────
  const handleSetDefault = async () => {
    if (isNew) return;
    try {
      await setDefaultStrategy(selected!.id);
      showToast('已设为默认策略');
      await load(search);
    } catch (e: any) {
      showToast('设置失败：' + e.message, '#d93025');
    }
  };
  const headerBg = isNew ? '#e8f5e9' : '#e3f2fd';
  // ── 策略列表抽屉（移动端）────────────────────────────────────────
  const StrategyDrawer = () => (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 300, display: 'flex', flexDirection: 'column',
      background: '#fff',
    }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid #e0e0e0', display: 'flex', alignItems: 'center', gap: 10, background: '#fafafa' }}>
        <span style={{ fontWeight: 700, fontSize: 14, color: '#202124' }}>📋 选择策略</span>
        <button onClick={closeDrawer}
          style={{ marginLeft: 'auto', background: '#f0f0f0', border: 'none', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer', color: '#5f6368' }}>
          关闭
        </button>
      </div>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {strategies.map((s: StrategyPoolItem) => (
          <div key={s.id} onClick={() => { selectItem(s); closeDrawer(); }}
            style={{
              padding: '11px 14px', cursor: 'pointer', borderBottom: '1px solid #f0f0f0',
              background: selected?.id === s.id ? '#e8f0fe' : 'transparent',
            }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
              <span style={{ fontWeight: 600, fontSize: 13, color: '#202124' }}>{s.is_default ? '⭐ ' : ''}{s.name}</span>
              {s.is_default && <span style={{ fontSize: 10, color: '#fbbc04' }}>默认</span>}
            </div>
            <div style={{ fontSize: 11, color: '#5f6368', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.description || '无描述'}</div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div style={{ display: 'flex', height: '100%', overflow: 'hidden', position: 'relative', flexDirection: isMobile ? 'column' : 'row' }}>
      {/* ── 抽屉（移动端）────────────────────────────────────────────── */}
      {isMobile && drawerOpen && <StrategyDrawer />}
      {/* ── Toast ──────────────────────────────────────────────────────── */}
      {toast && (
        <div style={{
          position: 'absolute', top: 16, right: 16, zIndex: 999,
          background: toast.includes('失败') || toast.includes('无效') || toast.includes('不能') ? '#fce8e6' : '#e8f5e9',
          color: toast.includes('失败') || toast.includes('无效') || toast.includes('不能') ? '#d93025' : '#1b5e20',
          padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 500,
          boxShadow: '0 2px 8px rgba(0,0,0,0.15)', maxWidth: 260,
        }}>
          {toast}
        </div>
      )}
      {/* ── 左侧：策略列表（PC端；移动端隐藏，由抽屉代替）────────────────── */}
      <div style={{ width: isMobile ? 0 : 258, flexShrink: 0, borderRight: isMobile ? 'none' : '1px solid #e0e0e0', display: 'flex', flexDirection: 'column', background: '#fafafa', overflow: 'hidden' }}>
        <div style={{ padding: '10px 10px', borderBottom: '1px solid #e0e0e0', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="\ud83d\udd0d 搜索策略..."
            style={{ width: '100%', boxSizing: 'border-box', padding: '6px 10px', border: '1px solid #d0d0d0', borderRadius: 6, fontSize: 13, outline: 'none' }} />
          <button onClick={handleNew}
            style={{ background: '#1a73e8', color: '#fff', border: 'none', borderRadius: 6, padding: '7px 0', fontSize: 13, cursor: 'pointer', fontWeight: 600 }}>
            + 新建策略
          </button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {loading && strategies.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 24, color: '#9e9e9e' }}>加载中...</div>
          ) : strategies.length === 0 && !search ? (
            <div style={{ textAlign: 'center', padding: '40px 16px', color: '#9e9e9e', fontSize: 13 }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}>📋</div>
              <div>策略池为空</div>
              <div style={{ marginTop: 6 }}>点击上方「新建策略」开始</div>
            </div>
          ) : strategies.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 24, color: '#9e9e9e', fontSize: 13 }}>没有匹配的策略</div>
          ) : strategies.map((s: StrategyPoolItem) => (
            <div key={s.id} onClick={() => selectItem(s)}
              style={{
                padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid #f0f0f0',
                background: selected?.id === s.id ? '#e8f0fe' : 'transparent',
              }}
              onMouseEnter={e => { if (selected?.id !== s.id) (e.currentTarget as HTMLElement).style.background = '#f0f4ff'; }}
              onMouseLeave={e => { if (selected?.id !== s.id) (e.currentTarget as HTMLElement).style.background = 'transparent'; }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: '#202124' }}>
                  {s.is_default ? '⭐ ' : ''}{s.name}{s.id.startsWith('__unsaved__') ? ' ' : ''}
                  {s.id.startsWith('__unsaved__') && <span style={{ fontSize: 10, color: '#fff', background: '#34a853', borderRadius: 4, padding: '1px 5px', marginLeft: 4 }}>未保存</span>}
                </span>
                {s.is_default && !s.id.startsWith('__unsaved__') && <span style={{ fontSize: 10, color: '#fbbc04' }}>默认</span>}
              </div>
              <div style={{ fontSize: 11, color: '#5f6368', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.description || '无描述'}
              </div>
              <div style={{ fontSize: 10, color: '#bbb', marginTop: 2 }}>
                {s.created_at ? s.created_at.slice(0, 10) : ''}
              </div>
            </div>
          ))}
        </div>
      </div>
      {/* ── 右侧：策略编辑器 ─────────────────────────────────────────── */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* 移动端顶部栏：显示当前策略 + 切换按钮 */}
        {isMobile && (
          <div style={{ padding: '8px 12px', borderBottom: '1px solid #e0e0e0', display: 'flex', gap: 8, alignItems: 'center', background: '#fafafa', flexWrap: 'wrap' }}>
            <button onClick={openDrawer}
              style={{ background: '#e8f0fe', border: '1px solid #c2d7fe', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer', color: '#1a73e8', fontWeight: 600 }}>
              📋 {editName || '选择策略'}
            </button>
            <span style={{ padding: '3px 10px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: isNew ? '#34a853' : '#1a73e8', color: '#fff' }}>
              {isNew ? '✏️ 新建' : '📝 编辑'}
            </span>
          </div>
        )}
        {/* 桌面端头部状态条 */}
        {!isMobile && (
        <div style={{ padding: '9px 14px', borderBottom: '1px solid #e0e0e0', display: 'flex', gap: 8, alignItems: 'center', background: headerBg, flexWrap: 'wrap' }}>
          <span style={{ padding: '3px 10px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: isNew ? '#34a853' : '#1a73e8', color: '#fff' }}>
            {isNew ? '✏️ 新建' : '📝 编辑'}
          </span>
          <input value={editName} onChange={e => setEditName(e.target.value)} placeholder="策略名称（必填）"
            style={{ flex: 1, minWidth: 120, padding: '5px 10px', border: '1px solid rgba(0,0,0,0.15)', borderRadius: 6, fontSize: 13, fontWeight: 600, background: '#fff' }} />
          <input value={editDesc} onChange={e => setEditDesc(e.target.value)} placeholder="策略描述（可选）"
            style={{ flex: 2, minWidth: 160, padding: '5px 10px', border: '1px solid rgba(0,0,0,0.15)', borderRadius: 6, fontSize: 13, background: '#fff' }} />
        </div>
        )}
        {/* JSON 编辑区 */}
        <div style={{ flex: 1, padding: '8px 12px', overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            <span style={{ fontSize: 11, color: '#5f6368', fontWeight: 600 }}>strategy_json</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
              {jsonError ? (
                <span style={{ fontSize: 11, color: '#d93025' }} title={jsonError}>❌ JSON 错误</span>
              ) : editJson ? (
                <span style={{ fontSize: 11, color: '#34a853' }}>✅ 有效</span>
              ) : null}
              <button onClick={handleFormatJson} title="格式化 JSON（缩进2空格）"
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', fontSize: 11, color: '#4fc3f7', padding: '2px 6px', borderRadius: 4 }}>
                🌿 格式化
              </button>
              <span style={{ fontSize: 11, color: '#aaa' }}>{isMac ? '⌘' : 'Ctrl'}+S 保存</span>
            </div>
          </div>
          <div style={{ flex: 1, overflow: 'hidden', border: jsonError ? '2px solid #d93025' : '2px solid #2d2d2d', borderRadius: 8 }}>
            <CodeMirror
              value={editJson}
              onChange={handleJsonChange}
              extensions={[
                json(),
                lineNumbers(),
                EditorView.theme({
                  '&': { height: '100%' },
                  '.cm-scroller': { fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", monospace', lineHeight: 1.75, overflow: 'auto' },
                  '.cm-content': { padding: '10px 0' },
                  '.cm-line': { padding: '0 12px' },
                }),
              ]}
              theme={oneDark}
              height="100%"
              style={{ height: '100%' }}
              basicSetup
            />
          </div>
          {jsonError && (
            <div style={{ fontSize: 11, color: '#d93025', background: '#fce8e6', borderRadius: 6, padding: '5px 10px', marginTop: 4 }}>
              {jsonError}
            </div>
          )}
        </div>
        {/* 底部操作栏 */}
        <div style={{ padding: '8px 12px', borderTop: '1px solid #e0e0e0', display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={handleDuplicate} disabled={!editJson}
              title="复制当前策略为副本"
              style={{ padding: '5px 12px', border: '1px solid #d0d0d0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 12, color: '#5f6368' }}>
              📄 克隆
            </button>
            <button onClick={handleSetDefault} disabled={isNew || !!(selected && selected.is_default)}
              style={{ padding: '5px 12px', border: '1px solid #f0f0f0', borderRadius: 6, background: '#fff', cursor: isNew || !!(selected && selected.is_default) ? 'not-allowed' : 'pointer', fontSize: 12, color: isNew || !!(selected && selected.is_default) ? '#ccc' : '#fbbc04' }}>
              {!!(selected && selected.is_default) ? '⭐ 已默认' : '⭐ 设为默认'}
            </button>
            <button onClick={handleDelete} disabled={isNew || deleting}
              style={{ padding: '5px 12px', border: '1px solid #fce8e6', borderRadius: 6, background: '#fff', cursor: isNew || deleting ? 'not-allowed' : 'pointer', fontSize: 12, color: isNew || deleting ? '#ccc' : '#d93025' }}>
              {deleting ? '删除中...' : '🗑 删除'}
            </button>
          </div>
          <button onClick={doSave} disabled={saving || !!jsonError}
            style={{
              padding: '7px 20px', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 700,
              background: saving || !!jsonError ? '#93c4fd' : '#1a73e8',
              color: '#fff', cursor: saving || !!jsonError ? 'not-allowed' : 'pointer',
            }}>
            {saving ? '保存中...' : jsonError ? '❌ JSON无效' : '💾 保存'}
          </button>
          <button onClick={handleRunSidebar}
            style={{
              padding: '7px 20px', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 700,
              background: jsonError ? '#93c4fd' : '#34a853',
              color: '#fff', cursor: jsonError ? 'not-allowed' : 'pointer',
            }}>
            ▶ 执行回测
          </button>
        </div>
      </div>
    </div>
  );
}


export function QuickBacktestPanel({ onRun, disabled }: { onRun: (taskId: string) => void; disabled?: boolean }) {
  const [stockQuery, setStockQuery] = useState('');
  const [stockResults, setStockResults] = useState<StockSearchResult[]>([]);
  const [stockResultsOpen, setStockResultsOpen] = useState(false);
  const [selectedStock, setSelectedStock] = useState<StockSearchResult | null>(null);
  const [syncState, setSyncState] = useState<'' | 'checking' | 'syncing' | 'ok' | 'error'>('');
  const [syncStatus, setSyncStatus] = useState('');
  const [strategies, setStrategies] = useState<StrategyPoolItem[]>([]);
  const [selectedStrategy, setSelectedStrategy] = useState<StrategyPoolItem | null>(null);
  const [startDate, setStartDate] = useState('2025-01-01');
  const [endDate, setEndDate] = useState('2026-05-01');
  const [initialCash, setInitialCash] = useState('1000000');
  const [running, setRunning] = useState(false);
  const [loadingStrategies, setLoadingStrategies] = useState(true);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    getStrategies().then(data => {
      setStrategies(data);
      setLoadingStrategies(false);
      const def = data.find(s => s.is_default) || data[0];
      if (def) setSelectedStrategy(def);
    }).catch(() => setLoadingStrategies(false));
  }, []);

  const handleStockSearch = (q: string) => {
    setStockQuery(q);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!q.trim()) { setStockResults([]); setStockResultsOpen(false); return; }
    searchTimer.current = setTimeout(async () => {
      try {
        const results = await searchStock(q);
        setStockResults(results.slice(0, 8));
        setStockResultsOpen(true);
      } catch { setStockResults([]); }
    }, 300);
  };

  const selectStock = async (s: StockSearchResult) => {
    setSelectedStock(s);
    setStockQuery(`${s.code} ${s.name}`);
    setStockResultsOpen(false);
    setSyncState('checking');
    setSyncStatus(`正在检查 ${s.code} K线数据...`);

    try {
      const checkRes = await fetch(`/api/v1/backtest/check_data?codes=${s.code}`);
      const checkData = await checkRes.json();

      if (checkData[s.code]) {
        // 有数据
        setSyncState('ok');
        setSyncStatus(`✓ ${s.name} 数据就绪`);
      } else {
        // 无数据，先同步
        setSyncState('syncing');
        setSyncStatus(`📥 正在获取 ${s.name} K线数据...`);
        const syncRes = await syncBacktestData(s.code);
        if (syncRes.success) {
          setSyncState('ok');
          setSyncStatus(`✓ ${s.name} K线同步完成（${syncRes.total} 条）`);
        } else {
          setSyncState('error');
          setSyncStatus(`✗ ${s.name} 数据获取失败：${syncRes.error}`);
        }
      }
    } catch (e: any) {
      setSyncState('error');
      setSyncStatus(`✗ 检查失败：${e.message}`);
    }
  };

  const handleRun = async () => {
    if (disabled) return;
    if (!selectedStock) { alert('请选择股票'); return; }
    if (!selectedStrategy) { alert('请选择策略'); return; }
    if (syncState === 'error') { alert('K线数据不可用，无法回测'); return; }
    if (syncState === 'checking' || syncState === 'syncing') { alert('数据同步中，请稍候...'); return; }
    setRunning(true);
    try {
      let strategyObj: any;
      const sj = selectedStrategy.strategy_json;
      strategyObj = typeof sj === 'string' ? JSON.parse(sj) : sj;
      // Clone and override
      strategyObj = JSON.parse(JSON.stringify(strategyObj));
      strategyObj.universe = { type: 'custom', custom_codes: [selectedStock.code] };
      strategyObj.start_date = startDate;
      strategyObj.end_date = endDate;
      strategyObj.risk_control = strategyObj.risk_control || {};
      strategyObj.risk_control.initial_cash = parseFloat(initialCash) || 1000000;
      strategyObj.initial_cash = parseFloat(initialCash) || 1000000;
      strategyObj.meta = strategyObj.meta || {};
      strategyObj.meta.name = `[快速回测] ${selectedStock.name} × ${selectedStrategy.name}`;

      const { task_id } = await submitBacktest(strategyObj as StrategyDSL);
      onRun(task_id);
    } catch (e: any) {
      alert('提交失败：' + e.message);
      setRunning(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: 8, gap: 10, overflowY: 'auto', height: '100%' }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: '#1a73e8' }}>📊 快速回测</div>
      <div style={{ background: '#fff', borderRadius: 8, border: '1px solid #e0e0e0', overflow: 'hidden' }}>

        {/* 股票选择 */}
        <div style={{ padding: '10px 12px', borderBottom: '1px solid #f0f0f0' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#5f6368', marginBottom: 8 }}>股票选择</div>
          <div style={{ position: 'relative' }}>
            <input
              value={stockQuery}
              onChange={e => handleStockSearch(e.target.value)}
              onFocus={() => stockResults.length > 0 && setStockResultsOpen(true)}
              onBlur={() => setTimeout(() => setStockResultsOpen(false), 150)}
              placeholder="输入股票代码或名称搜索..."
              style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #d0d0d0', borderRadius: 8, fontSize: 14, outline: 'none' }}
            />
            {stockResultsOpen && stockResults.length > 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #d0d0d0', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.12)', zIndex: 100, maxHeight: 240, overflowY: 'auto' }}>
                {stockResults.map(s => (
                  <div key={s.code} onMouseDown={() => selectStock(s)}
                    style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 14, display: 'flex', gap: 10 }}
                    onMouseEnter={e => (e.currentTarget as HTMLElement).style.background = '#f0f4ff'}
                    onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = 'transparent'}
                  >
                    <span style={{ fontFamily: 'monospace', color: '#1a73e8', fontWeight: 600 }}>{s.code}</span>
                    <span style={{ color: '#202124' }}>{s.name}</span>
                    <span style={{ marginLeft: 'auto', fontSize: 11, color: '#9e9e9e' }}>{s.market}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {selectedStock && (
            <div style={{ marginTop: 6, fontSize: 12,
              color: syncState === 'error' ? '#d93025' : syncState === 'ok' ? '#34a853' : '#f57c00' }}>
              {syncStatus || `已选：${selectedStock.code} ${selectedStock.name}`}
            </div>
          )}
        </div>

        {/* 策略选择 */}
        <div style={{ padding: '10px 12px', borderBottom: '1px solid #f0f0f0' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#5f6368', marginBottom: 8 }}>策略选择</div>
          {loadingStrategies ? (
            <div style={{ color: '#9e9e9e', fontSize: 13 }}>加载策略池...</div>
          ) : strategies.length === 0 ? (
            <div style={{ color: '#d93025', fontSize: 13 }}>策略池为空，请先去「策略池」创建策略</div>
          ) : (
            <select
              value={selectedStrategy?.id || ''}
              onChange={e => setSelectedStrategy(strategies.find(s => s.id === e.target.value) || null)}
              style={{ width: '100%', padding: '9px 12px', border: '1px solid #d0d0d0', borderRadius: 8, fontSize: 14, outline: 'none', background: '#fff' }}
            >
              {strategies.map(s => (
                <option key={s.id} value={s.id}>{s.is_default ? '⭐ ' : ''}{s.name}</option>
              ))}
            </select>
          )}
        </div>

        {/* 回测区间 + 初始资金 */}
        <div style={{ padding: '10px 12px', display: 'flex', gap: 12, flexWrap: 'wrap', borderBottom: '1px solid #f0f0f0' }}>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#5f6368', marginBottom: 8 }}>开始日期</div>
            <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #d0d0d0', borderRadius: 8, fontSize: 14, outline: 'none' }} />
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#5f6368', marginBottom: 8 }}>结束日期</div>
            <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #d0d0d0', borderRadius: 8, fontSize: 14, outline: 'none' }} />
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#5f6368', marginBottom: 8 }}>初始资金</div>
            <input type="number" value={initialCash} onChange={e => setInitialCash(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #d0d0d0', borderRadius: 8, fontSize: 14, outline: 'none' }} />
          </div>
        </div>

        {/* 执行按钮 */}
        <div style={{ padding: '10px 12px', display: 'flex', justifyContent: 'center' }}>
          <button
            onClick={handleRun}
            disabled={running || !selectedStock || !selectedStrategy || !!disabled}
            style={{
              padding: '11px 48px', border: 'none', borderRadius: 8,
              background: running || disabled ? '#93c4fd' : (!selectedStock || !selectedStrategy) ? '#eee' : '#1a73e8',
              color: running || disabled ? '#fff' : (!selectedStock || !selectedStrategy) ? '#ccc' : '#fff',
              cursor: running || !selectedStock || !selectedStrategy || disabled ? 'not-allowed' : 'pointer',
              fontSize: 15, fontWeight: 700,
            }}
          >
            {disabled ? '📋 查看历史' : running ? '⏳ 执行中...' : '▶ 执行回测'}
          </button>
        </div>
      </div>
    </div>
  );
}


// ── 指标卡（移动端单列）──────────────────────────────────────────────────────
export function MetricCard({ item }: { item: { label: string; value: string; good: boolean } }) {
  return (
    <div style={{ background: '#f8f9fa', borderRadius: 8, padding: '10px 8px', textAlign: 'center' }}>
      <div style={{ fontSize: 11, color: '#5f6368', marginBottom: 4 }}>{item.label}</div>
      <div style={{ fontSize: 16, fontWeight: 700, color: item.good ? '#34a853' : '#ea4335' }}>{item.value}</div>
    </div>
  );
}



