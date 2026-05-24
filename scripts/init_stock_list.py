#!/usr/bin/env python3
"""
一次性脚本：将全量A股（主板+创业板+科创板）入库
入库后表名：dim_stock_all
"""
import pymysql
import akshare as ak
from datetime import datetime
import os

def _env(key, default=""):
    return os.environ.get(key, default)

def _require(key, fallback=""):
    val = os.environ.get(key)
    if val is None:
        if fallback:
            return fallback
        raise RuntimeError(f"缺少必需的环境变量: {key}")
    return val

DB_CONF = {
    "host": "127.0.0.1",
    "user": _env("DB_USER", "root"),
    "password": _require("DB_PASSWORD"),
    "database": "a_stock_analyzer",
    "charset": "utf8mb4",
    "cursorclass": pymysql.cursors.DictCursor,
}

def code_with_prefix(code):
    """给6位代码加上sh/sz前缀"""
    code = code.strip()
    if code.startswith(('6', '5', '7', '68')):
        return 'sh' + code
    else:
        return 'sz' + code

def main():
    print(f"[{datetime.now().strftime('%H:%M:%S')}] 开始获取全量A股数据...")
    df = ak.stock_info_a_code_name()
    print(f"共获取 {len(df)} 条记录")

    # 建表（如果不存在）
    conn = pymysql.connect(**DB_CONF)
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dim_stock_all (
            id INT AUTO_INCREMENT PRIMARY KEY,
            stock_code VARCHAR(10) NOT NULL COMMENT '股票代码（带sh/sz前缀）',
            stock_name VARCHAR(50) NOT NULL COMMENT '股票名称',
            raw_code VARCHAR(10) NOT NULL COMMENT '原始6位代码',
            board_type VARCHAR(10) COMMENT '板块类型：main/main_kc/gem',
            is_active TINYINT DEFAULT 1 COMMENT '是否在交易',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uk_code (stock_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='A股全量股票列表';
    """)
    conn.commit()
    print("表结构创建完成")

    # 区分板块类型
    def get_board_type(code):
        code = code.strip()
        if code.startswith('6') and not code.startswith('688'):
            return 'main'      # 沪市主板
        elif code.startswith('688'):
            return 'main_kc'   # 科创板
        elif code.startswith('000') or code.startswith('001'):
            return 'main_sz'   # 深市主板
        elif code.startswith('300'):
            return 'gem'       # 创业板
        else:
            return 'other'

    # 清空旧数据
    cursor.execute("TRUNCATE TABLE dim_stock_all")
    conn.commit()
    print("已清空旧数据")

    # 批量插入
    records = []
    for _, row in df.iterrows():
        raw_code = row['code'].strip()
        records.append((
            code_with_prefix(raw_code),
            row['name'].strip(),
            raw_code,
            get_board_type(raw_code),
        ))

    # 分批插入，每批500条
    batch_size = 500
    total = len(records)
    for i in range(0, total, batch_size):
        batch = records[i:i+batch_size]
        cursor.executemany(
            "INSERT INTO dim_stock_all (stock_code, stock_name, raw_code, board_type) VALUES (%s, %s, %s, %s)",
            batch
        )
        conn.commit()
        print(f"  已插入 {min(i+batch_size, total)}/{total} 条")

    # 验证
    cursor.execute("SELECT COUNT(*) as cnt FROM dim_stock_all")
    count = cursor.fetchone()['cnt']

    cursor.execute("""
        SELECT board_type, COUNT(*) as cnt 
        FROM dim_stock_all 
        GROUP BY board_type 
        ORDER BY cnt DESC
    """)
    print("\n板块分布：")
    for row in cursor.fetchall():
        print(f"  {row['board_type']}: {row['cnt']} 只")

    print(f"\n✅ 入库完成！共 {count} 只股票")
    conn.close()

if __name__ == "__main__":
    main()
