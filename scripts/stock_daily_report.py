#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A股每日报告生成器 v9
支持午盘（轻量）和收盘（完整）两种模式
数据源：push2delay（指数/板块） + Sina多页采样（市场情绪/强势股/短线精选）

数据获取通过 requests 统一管理，交易日历从 services.trading_calendar 导入。

定时任务：
  5 12 * * 1-5 /usr/bin/python3 /path/to/a-stock-analyzer-public/scripts/stock_daily_report.py --type noon
  0 18 * * 1-5 /usr/bin/python3 /path/to/a-stock-analyzer-public/scripts/stock_daily_report.py --type close

注：脚本会自动跳过周末和节假日（根据上交所休市安排）。
"""

import subprocess, time, os, ssl, json, smtplib, argparse, csv, tempfile, logging
from datetime import datetime
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from concurrent.futures import ThreadPoolExecutor, as_completed
from string import Template

import requests

from config import (
    DB_CONF, SMTP_CONF, STOCK_REPORT_RECIPIENT,
    PROXY_ON, PROXY_OFF, PROXY_URL,
    MODE_CONFIG, LOG_DIR,
)
from services.db import get_conn as get_mysql_conn
from services.trading_calendar import is_trading_day

logger = logging.getLogger(__name__)

LOG_DIR   = LOG_DIR
SMTP_CFG  = SMTP_CONF
RECIPIENT = STOCK_REPORT_RECIPIENT

# 请求用 Session（复用连接）
_SESSION = requests.Session()
_SESSION.trust_env = False
_SESSION.headers.update({"User-Agent": "Mozilla/5.0"})


def _http_get(url, timeout=15, referer="https://finance.sina.com.cn", proxy=False):
    """统一 HTTP GET，支持代理/直连"""
    headers = {"Referer": referer}
    proxies = {"http": PROXY_URL, "https": PROXY_URL} if proxy else None
    try:
        r = _SESSION.get(url, headers=headers, proxies=proxies, timeout=timeout)
        r.encoding = "utf-8"
        return r.text
    except Exception as e:
        return ""


def _http_get_bytes(url, timeout=15, referer="https://gu.qq.com", proxy=False):
    """返回 bytes，供 GBK 编码的情况使用"""
    headers = {"Referer": referer}
    proxies = {"http": PROXY_URL, "https": PROXY_URL} if proxy else None
    try:
        r = _SESSION.get(url, headers=headers, proxies=proxies, timeout=timeout)
        return r.content
    except Exception as e:
        return b""


def sh(cmd, timeout=120, proxy=True):
    env = os.environ.copy()
    if proxy:
        for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
            env[k] = PROXY_URL
    try:
        r = subprocess.run(cmd, shell=True, capture_output=True, text=True,
                          timeout=timeout, env=env)
        return r.stdout.strip(), r.stderr.strip()
    except subprocess.TimeoutExpired:
        return "", "TIMEOUT"
    except Exception as e:
        return "", str(e)

def section(title):
    print(f"\n{'='*50}\n  {title}\n{'='*50}")

def log(msg):
    print(msg)


def save_to_mysql(mode, raw_data):
    """
    使用 pymysql 直接连接 MySQL，将报告数据存入 a_stock_analyzer 数据库
    数仓模型：fact_report_master + fact_report_stock_detail + fact_report_sector_detail
    """
    now_dt = datetime.now()
    trade_date = str(now_dt.date())
    report_type = 'MIDDAY' if mode == 'noon' else 'CLOSE'
    overview = raw_data.get("overview", {})

    try:
        conn = get_mysql_conn()
        cursor = conn.cursor()

        # 1. 删除旧报告记录
        cursor.execute(
            "SELECT report_id FROM fact_report_master WHERE trade_date=%s AND report_type=%s",
            (trade_date, report_type)
        )
        old_ids = [r['report_id'] for r in cursor.fetchall()]
        if old_ids:
            placeholders = ','.join(['%s'] * len(old_ids))
            cursor.execute(f"DELETE FROM fact_report_stock_detail WHERE report_id IN ({placeholders})", old_ids)
            cursor.execute(f"DELETE FROM fact_report_sector_detail WHERE report_id IN ({placeholders})", old_ids)
            cursor.execute(f"DELETE FROM fact_report_master WHERE report_id IN ({placeholders})", old_ids)
            conn.commit()

        # 2. 插入报告主记录
        cursor.execute(
            """INSERT INTO fact_report_master
               (trade_date, report_type, report_time, total_stocks, up_count, down_count,
                limit_up, limit_down, avg_change_pct)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (
                trade_date,
                report_type,
                now_dt.strftime("%H:%M:%S"),
                overview.get("total", 0),
                overview.get("up", 0),
                overview.get("down", 0),
                overview.get("lu", 0),
                overview.get("ld", 0),
                overview.get("avg", 0),
            )
        )
        report_id = cursor.lastrowid
        conn.commit()
        if not report_id:
            log("FAIL: report_id is 0")
            conn.close()
            return False
        log(f"OK fact_report_master id={report_id}")

        # 3. 写入个股明细
        tags = {'strong': 'STRONG', 'short': 'SHORT_PICK'}
        for pick_type in ["strong", "short"]:
            items = raw_data.get(f"{pick_type}_raw", [])
            tag = tags[pick_type]
            for rank, item in enumerate(items, 1):
                cursor.execute(
                    "INSERT IGNORE INTO dim_stock (stock_code, stock_name, sector_name) VALUES (%s, %s, %s)",
                    (item["code"], item["name"], item.get("sector", ""))
                )
                cursor.execute(
                    "INSERT INTO fact_report_stock_detail (report_id, stock_code, price, change_pct, turnover, tag, rank_order) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                    (report_id, item["code"], item["price"], item["change_p"], item["turnover"], tag, rank)
                )
        conn.commit()
        log(f"OK fact_report_stock_detail strong={len(raw_data.get('strong_raw',[]))} short={len(raw_data.get('short_raw',[]))}")

        # 3c. 资金主攻
        money_items = raw_data.get("top_amount_raw", [])
        for rank, item in enumerate(money_items, 1):
            cursor.execute(
                "INSERT IGNORE INTO dim_stock (stock_code, stock_name, sector_name) VALUES (%s, %s, %s)",
                (item["code"], item["name"], item.get("sector", ""))
            )
            cursor.execute(
                "INSERT INTO fact_report_stock_detail (report_id, stock_code, price, change_pct, turnover, tag, rank_order) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                (report_id, item["code"], item["price"], item["change_p"], item.get("turnover", 0), 'MONEY', rank)
            )
        conn.commit()
        log(f"OK fact_report_money_leader {len(money_items)} rows")

        # 4. 板块明细
        sectors = raw_data.get("sectors_raw", [])
        for rank, sec in enumerate(sectors, 1):
            cursor.execute(
                "INSERT INTO fact_report_sector_detail (report_id, sector_name, change_pct, leader_stock_code, turnover, rank_order) VALUES (%s, %s, %s, %s, %s, %s)",
                (report_id, sec["name"], sec["change_p"], sec.get("leader", ""), sec.get("turnover", 0), rank)
            )
        conn.commit()
        log(f"OK fact_report_sector_detail {len(sectors)} rows")

        conn.close()
        log(f"DONE MySQL report_id={report_id}")
        return True

    except Exception as e:
        log(f"ERROR MySQL: {e}")
        return False


def sina_fetch_page(page=1, sort='changepercent', asc=0, retry=2):
    """通过 requests 获取 Sina 行情中心 JSON 数据"""
    url = (f"http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
           f"Market_Center.getHQNodeData?page={page}&num=100&sort={sort}"
           f"&asc={asc}&node=hs_a&_s_r_a=page")
    for attempt in range(retry):
        try:
            raw = _http_get(url, referer="https://finance.sina.com.cn")
            if raw:
                return json.loads(raw)
        except Exception:
            pass
        if attempt == retry - 1:
            break
    return []


def is_main_or_gem(symbol):
    code = symbol[2:]
    return (
        code.startswith(('000','001'))
        or code.startswith(('300'))
        or code.startswith(('600','601','603','605','606','607'))
    )


def fetch_sina_market(mode):
    cfg = MODE_CONFIG[mode]
    pages = cfg["sina_pages"]
    thresh = cfg["strong_threshold"]

    sort_configs = [
        ('changepercent', 0), ('changepercent', 1),
        ('amount', 0),         ('amount', 1),
    ]

    all_stocks = {}
    log(f"  Sina 采样中 {pages} 页 × {len(sort_configs)} 种排序 ...")
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = {executor.submit(sina_fetch_page, p, s, a): (s, a, p)
                   for s, a in sort_configs for p in range(1, pages+1)}
        for future in as_completed(futures):
            for d in future.result():
                sym = d['symbol']
                if sym not in all_stocks:
                    all_stocks[sym] = d

    log(f"  Sina 去重后共 {len(all_stocks)} 只不同股票")

    stocks = [d for d in all_stocks.values()
               if not d['name'].startswith('ST') and '退' not in d['name']]

    total_est = 5836
    up_s   = sum(1 for d in stocks if float(d['changepercent']) > 0)
    down_s = sum(1 for d in stocks if float(d['changepercent']) < 0)
    flat_s = len(stocks) - up_s - down_s
    scale  = total_est / max(len(stocks), 1)
    avg_pct = sum(float(d['changepercent']) for d in stocks) / max(len(stocks), 1)

    overview = {
        'total': total_est,
        'up': int(up_s * scale),
        'down': int(down_s * scale),
        'flat': total_est - int(up_s * scale) - int(down_s * scale),
        'avg': avg_pct,
        'lu': sum(1 for d in all_stocks.values() if float(d['changepercent']) >= 9.5),
        'ld': sum(1 for d in all_stocks.values() if float(d['changepercent']) <= -9.5),
    }

    strong = sorted(
        [d for d in all_stocks.values() if float(d['changepercent']) > thresh
         and not d['name'].startswith('ST') and is_main_or_gem(d['symbol'])],
        key=lambda x: float(x['changepercent']), reverse=True
    )
    strong_total   = len(strong)
    strong_display = min(50, strong_total)
    strong = strong[:strong_display]

    short = sorted(
        [d for d in all_stocks.values()
         if float(d['amount']) > 3e8 and float(d['changepercent']) > 2
         and not d['name'].startswith('ST')],
        key=lambda x: float(x['amount']), reverse=True
    )[:20]
    short_total = len(short)

    for kind, data_list in [("strong", strong), ("short", short)]:
        if data_list:
            with open(f'/tmp/stock_{kind}_{mode}.csv', 'w', newline='', encoding='utf-8-sig') as f:
                w = csv.DictWriter(f, fieldnames=['名称','代码','最新价','涨跌幅','成交额'])
                w.writeheader()
                for d in data_list:
                    w.writerow({
                        '名称': d['name'], '代码': d['symbol'],
                        '最新价': d['trade'], '涨跌幅': d['changepercent'],
                        '成交额': d['amount']
                    })

    def stock_to_dict(d):
        return {
            "name": d['name'],
            "code": d['symbol'],
            "price": float(d['trade']) if d['trade'] else 0,
            "change_p": float(d['changepercent']) if d['changepercent'] else 0,
            "turnover": float(d['amount']) / 1e8,
        }

    strong_raw = [stock_to_dict(d) for d in strong]
    short_raw  = [stock_to_dict(d) for d in short]

    return overview, strong_total, strong_display, short_total, strong_raw, short_raw


def fetch_index():
    """通过 requests 获取腾讯指数行情"""
    codes_map = {"上证指数":"sh000001","深证成指":"sz399001",
                 "创业板指":"sz399006","科创50":"sh000688"}
    query = ",".join(codes_map.values())
    url = f"https://qt.gtimg.cn/q={query}"
    raw_bytes = _http_get_bytes(url, referer="https://gu.qq.com")
    if raw_bytes:
        try:
            raw = raw_bytes.decode("gbk")
        except Exception:
            raw = raw_bytes.decode("utf-8", errors="replace")
    else:
        raw = ""

    rows = []
    indices_raw = []
    for line in raw.split("\n"):
        if "=" not in line:
            continue
        val = line.split("=", 1)[1].strip('\";\n ')
        flds = val.split("~")
        if len(flds) < 48:
            continue
        try:
            name  = flds[1]
            curr  = float(flds[3])
            chg   = float(flds[31])
            chg_p = float(flds[32])
            amt   = float(flds[37]) / 1e4
            rows.append([name, f"{curr:.2f}", chg, chg_p, f"{amt:.2f}亿"])
            indices_raw.append({
                "name": name,
                "code": codes_map.get(name, ""),
                "price": curr,
                "change": chg,
                "change_p": chg_p,
                "turnover": amt,
            })
        except Exception:
            rows.append([flds[1] if len(flds)>1 else "?", "解析失败", 0, 0, "—"])
            indices_raw.append({"name": flds[1] if len(flds)>1 else "?", "code": "", "price": 0, "change": 0, "change_p": 0, "turnover": 0})
    if not rows:
        rows.append(["获取失败", "", 0, 0, ""])
    return ["指数","最新价","涨跌额","涨跌幅%","成交额"], rows, indices_raw


def fetch_hot_sectors(n=10):
    """通过 requests 获取东方财富热点板块"""
    url = (
        "http://push2delay.eastmoney.com/api/qt/clist/get"
        "?pn=1&pz=20&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281"
        "&fltt=2&invt=2&fid=f3&fs=m:90+t:2+f:!50"
        "&fields=f2,f3,f4,f12,f14,f20,f128,f136"
    )
    raw = _http_get(url, referer="https://www.eastmoney.com", timeout=15)
    if not raw:
        return None, [], []
    try:
        obj = json.loads(raw)
        items = obj.get("data", {}).get("diff", [])
        rows = []
        sectors_raw = []
        for i, item in enumerate(items[:n], 1):
            leader_change = float(item.get("f136") or 0)
            turnover = float(item.get("f20", 0) or 0)
            rows.append([
                f"{i}", item.get("f14",""), item.get("f3",0),
                item.get("f128") or "—", leader_change,
                f"{turnover/1e8:.1f}亿",
            ])
            sectors_raw.append({
                "name": item.get("f14", ""),
                "change_p": float(item.get("f3") or 0),
                "leader": item.get("f128") or "",
                "leader_change": leader_change,
                "turnover": turnover / 1e8,
            })
        return ["#","板块","涨跌幅%","龙头","龙头涨幅%","成交额"], rows, sectors_raw
    except Exception:
        return None, [], []


def fetch_top_amount(n=10):
    pages = 2 if n > 10 else 1
    all_data = []
    for p in range(1, pages + 1):
        all_data.extend(sina_fetch_page(page=p, sort='amount', asc=0))
    rows_raw = sorted(
        [(d['name'], d['symbol'], float(d['trade']), float(d['changepercent']), float(d['amount']))
         for d in all_data],
        key=lambda x: x[4], reverse=True
    )[:n]
    rows = [[r[0], r[2], r[3], f"{r[4]/1e8:.1f}亿"] for r in rows_raw]
    top_amount_raw = [
        {"name": r[0], "code": r[1], "price": r[2], "change_p": r[3], "turnover": r[4]/1e8}
        for r in rows_raw
    ]
    return ["名称","最新价","涨跌幅%","成交额"], rows, top_amount_raw


HTml_HEAD_TPL = Template("""<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body{font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;margin:0;padding:16px;background:#f5f5f5;color:#333;max-width:800px;margin:0 auto}
  .card{background:#fff;border-radius:12px;padding:16px;margin-bottom:16px;box-shadow:0 1px4px rgba(0,0,0,.08)}
  .card table{max-height:400px;overflow-y:auto;display:block}
  h2{font-size:17px;margin:0 0 12px;color:#1a1a1a;border-left:4px solid #$color;padding-left:10px}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{background:#f0f0f0;padding:7px 8px;text-align:left;font-weight:600;color:#333}
  td{padding:6px 8px;border-bottom:1px solid #eee}
  tr:last-child td{border-bottom:none}
  .up{color:#e74c3c} .dn{color:#27ae60} .neu{color:#999}
  .summary-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .summary-item{background:#f9f9f9;border-radius:8px;padding:10px;text-align:center}
  .summary-item .num{font-size:22px;font-weight:700;color:#1a1a1a}
  .summary-item .lbl{font-size:11px;color:#888;margin-top:2px}
  .warn{font-size:12px;color:#888;text-align:center;margin-top:16px}
  .footer{text-align:center;font-size:11px;color:#bbb;margin-top:8px}
  .note{font-size:11px;color:#aaa;text-align:center;margin-top:4px}
</style>
</head>
<body>""")
HTML_FOOT = """<div class="warn">⚠️ 仅供参考，不构成投资建议</div>
<div class="footer">由 OpenClaw 自动生成 | 数据来源：东方财富(push2delay) + 新浪财经(Sina采样)</div>
</body></html>"""

def html_table(headers, rows):
    if not rows:
        return "<p>无数据</p>"
    th = "".join(f"<th>{h}</th>" for h in headers)
    trs = []
    for row in rows:
        tds = []
        for v in row:
            cls = ""
            if isinstance(v, (int, float)):
                if v > 0:   v = f"+{v:.2f}"; cls = "up"
                elif v < 0:  v = f"{v:.2f}";   cls = "dn"
                else:         v = f"{v:.2f}";   cls = "neu"
                tds.append(f'<td class="{cls}">{v}</td>' if cls else f"<td>{v}</td>")
            else:
                tds.append(f"<td>{v}</td>")
        trs.append(f"<tr>{''.join(tds)}</tr>")
    return f"<table><thead><tr>{th}</tr></thead><tbody>{''.join(trs)}</tbody></table>"


def build_html(mode, data, cfg):
    color = cfg["color"]
    head = HTml_HEAD_TPL.substitute(color=color)
    parts = [head]
    parts.append(f"""
<div class="card">
  <h2 style="border-left-color:{color};font-size:20px">{cfg['title']}</h2>
  <div style="color:#888;font-size:12px;margin-top:4px">
    {data['report_time']} &nbsp;|&nbsp; {data['session_label']}
  </div>
  <div class="note">⚠️ 市场情绪基于新浪财经采样估算，供参考</div>
</div>
""")
    if data["index"]:
        parts.append(f"<div class='card'><h2>📊 大盘指数</h2>{data['index']}</div>")
    if data["overview"]:
        parts.append(f"<div class='card'><h2>📈 市场情绪</h2>{data['overview']}</div>")
    if data["sectors"]:
        parts.append(f"<div class='card'><h2>🔥 热点板块 TOP{cfg['sector_count']}</h2><div style='max-height:450px;overflow-y:auto'>{data['sectors']}</div></div>")
    if data["top_amount"]:
        parts.append(f"<div class='card'><h2>💰 资金主攻 TOP{cfg['amount_count']}</h2><div style='max-height:450px;overflow-y:auto'>{data['top_amount']}</div></div>")
    if data["strong"]:
        note = f"（共{data['strong_total']}只涨幅超{cfg['strong_threshold']}%，主板+创业板）"
        parts.append(f"<div class='card'><h2>🚀 强势股 {note}</h2>{data['strong']}</div>")
    if data["short"] and cfg.get("short_pick"):
        note = f"（共{data['short_total']}只，成交额>3亿且涨幅>2%非ST）"
        parts.append(f"<div class='card'><h2>🎯 短线精选 {note}</h2>{data['short']}</div>")
    parts.append(HTML_FOOT)
    return "".join(parts)


def read_csv(mode, kind, max_rows=20):
    path = f"/tmp/stock_{kind}_{mode}.csv"
    if not os.path.exists(path):
        return [], 0
    rows = []
    total = 0
    with open(path, encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader):
            total += 1
            if i >= max_rows:
                break
            try:
                rows.append([
                    row["名称"], row["代码"],
                    float(row["最新价"]), float(row["涨跌幅"]),
                    f"{float(row['成交额'])/1e8:.1f}亿",
                ])
            except Exception:
                pass
    return rows, total


def send_email(html_body: str, subject: str):
    msg = MIMEMultipart("alternative")
    msg["Subject"], msg["From"], msg["To"] = subject, SMTP_CFG["user"], RECIPIENT
    msg.attach(MIMEText(html_body, "html", "utf-8"))
    ctx = ssl.create_default_context()
    try:
        with smtplib.SMTP_SSL(SMTP_CFG["server"], SMTP_CFG["port"], context=ctx) as srv:
            srv.login(SMTP_CFG["user"], SMTP_CFG["password"])
            srv.sendmail(SMTP_CFG["user"], RECIPIENT, msg.as_string())
        log(f"✅ 邮件已发送至 {RECIPIENT}")
        return True
    except Exception as e:
        log(f"❌ 邮件发送失败: {e}")
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--type", choices=["noon","close"], default="close")
    parser.add_argument("--skip-mysql", action="store_true", help="跳过 MySQL 存储")
    args = parser.parse_args()
    mode = args.type
    cfg  = MODE_CONFIG[mode]

    os.makedirs(LOG_DIR, exist_ok=True)

    # ── 节假日检查 ───────────────────────────────
    if not is_trading_day():
        print("⚠️ 今天是节假日/周末休市日，跳过报告")
        return

    now_str     = datetime.now().strftime("%Y-%m-%d")
    now_display = datetime.now().strftime("%Y-%m-%d %H:%M")
    session_label = "上午半场总结" if mode == "noon" else "全天收盘"

    print(f"\n{'#'*60}")
    print(f"# {cfg['title']}  {now_display}")
    print(f"{'#'*60}")

    section("🌐 开启代理")
    sh(PROXY_ON, proxy=False)
    time.sleep(3)
    ready, _ = sh("curl -s --max-time 3 http://127.0.0.1:7890", proxy=False)
    print(f"代理状态: {'✅ 就绪' if 'connection refused' not in ready.lower() else '❌ 未就绪'}")

    section("📊 大盘指数")
    h, rows, indices_raw = fetch_index()
    index_html = html_table(h, rows)
    print(f"大盘指数: {len(rows)} 条")

    section(f"📈 市场情绪（Sina采样估算，{cfg['sina_pages']}页×4排序）")
    overview, strong_total, strong_display, short_total, strong_raw, short_raw = fetch_sina_market(mode)
    if overview:
        ov = overview
        overview_html = f"""
<div class="summary-grid">
  <div class="summary-item"><div class="num">{ov['total']}</div><div class="lbl">股票总数</div></div>
  <div class="summary-item"><div class="num up">+{ov['up']}</div><div class="lbl">上涨</div></div>
  <div class="summary-item"><div class="num dn">{ov['down']}</div><div class="lbl">下跌</div></div>
  <div class="summary-item"><div class="num neu">{ov['flat']}</div><div class="lbl">平盘</div></div>
  <div class="summary-item"><div class="num up">🔴 {ov['lu']}</div><div class="lbl">涨停</div></div>
  <div class="summary-item"><div class="num dn">🟢 {ov['ld']}</div><div class="lbl">跌停</div></div>
</div>
<div style="margin-top:10px;text-align:center;color:#888;font-size:13px">
  全市场估算平均涨幅：<strong class="{'up' if ov['avg']>=0 else 'dn'}">{ov['avg']:+.2f}%</strong>
</div>"""
        print(f"估算: 总{ov['total']} 涨{ov['up']} 跌{ov['down']} 平{ov['flat']} 涨停{ov['lu']} 跌停{ov['ld']} 均幅{ov['avg']:.2f}%")
    else:
        overview_html = "<p>获取失败</p>"
        print("市场情绪获取失败")

    section(f"🔥 热点板块 TOP{cfg['sector_count']}")
    hots = fetch_hot_sectors(cfg["sector_count"])
    h = hots[0] if hots else None
    rows = hots[1] if hots else []
    sectors_raw = hots[2] if hots and len(hots) > 2 else []
    sectors_html = html_table(h, rows) if rows else "<p>获取失败</p>"
    print(f"热点板块: {len(rows)} 条")

    section(f"💰 资金主攻 TOP{cfg['amount_count']}")
    h, rows, top_amount_raw = fetch_top_amount(cfg["amount_count"])
    top_amount_html = html_table(h, rows) if rows else "<p>获取失败</p>"
    print(f"成交额TOP: {len(rows)} 条")

    section(f"🚀 强势股（>{cfg['strong_threshold']}%）")
    rows_s, _ = read_csv(mode, "strong", strong_display)
    strong_html = html_table(["名称","代码","最新价","涨跌幅%","成交额"], rows_s) if rows_s else "<p>获取失败或无数据</p>"
    print(f"强势股: 共{strong_total}只，展示{len(rows_s)}只")

    short_html = ""
    if cfg["short_pick"]:
        section("🎯 短线精选")
        short_display = min(50, short_total)
        rows_sh, _ = read_csv(mode, "short", short_display)
        short_html = html_table(["名称","代码","最新价","涨跌幅%","成交额"], rows_sh) if rows_sh else "<p>获取失败或无数据</p>"
        print(f"短线精选: 共{short_total}只，展示{len(rows_sh)}只")

    sh(PROXY_OFF, proxy=False)
    print("\n代理已关闭")

    # 准备并行任务所需数据
    raw_data = {
        "overview":       overview,
        "indices_raw":   indices_raw,
        "sectors_raw":   sectors_raw,
        "top_amount_raw": top_amount_raw,
        "strong_raw":    strong_raw,
        "short_raw":     short_raw,
    }
    data = {
        "report_time":   now_display,
        "session_label": session_label,
        "index":         index_html,
        "overview":      overview_html,
        "sectors":       sectors_html,
        "top_amount":   top_amount_html,
        "strong":        strong_html,
        "strong_total":  strong_total,
        "strong_display": strong_display,
        "short":         short_html,
        "short_total":   short_total,
    }
    html_body = build_html(mode, data, cfg)
    subject   = f"{cfg['title']} {now_str}"

    # 并行执行：MySQL 入库 + 邮件发送
    mysql_ok, email_ok = False, False

    def task_mysql():
        if args.skip_mysql:
            log("跳过 MySQL 存储（--skip-mysql）")
            return True
        section("💾 MySQL 存储")
        return save_to_mysql(mode, raw_data)

    def task_email():
        section("📧 发送邮件")
        ok = send_email(html_body, subject)
        if not ok:
            log("⚠️ 邮件发送失败，已保存 HTML 备份")
            bak_path = f"/tmp/{mode}_{now_str}.html"
            with open(bak_path, "w", encoding="utf-8") as f:
                f.write(html_body)
            log(f"备份已保存到 {bak_path}")
        return ok

    with ThreadPoolExecutor(max_workers=2) as executor:
        f_mysql = executor.submit(task_mysql)
        f_email = executor.submit(task_email)

        for future in as_completed([f_mysql, f_email]):
            try:
                if future == f_mysql:
                    mysql_ok = future.result()
                else:
                    email_ok = future.result()
            except Exception as e:
                log(f"并行任务异常: {e}")

    if not mysql_ok:
        log("⚠️ MySQL 入库失败")

    section("✅ 报告完毕")

if __name__ == "__main__":
    main()