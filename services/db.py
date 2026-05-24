"""
数据库连接池 + 股票名称查询 + K线查询
所有模块统一从这里获取连接，支持连接池复用。
"""
import pymysql
import pymysql.cursors
from dbutils.pooled_db import PooledDB
import logging
from config import DB_CONF

logger = logging.getLogger(__name__)

_pool = None


def get_conn():
    """
    从连接池获取数据库连接。
    使用完毕务必调用 conn.close() 归还到池中。
    """
    global _pool
    if _pool is None:
        _pool = PooledDB(
            creator=pymysql,
            mincached=2,
            maxcached=10,
            maxconnections=20,
            blocking=True,
            cursorclass=pymysql.cursors.DictCursor,
            init_command="SET character_set_results = utf8mb4",
            **DB_CONF,
        )
    return _pool.connection()


def get_stock_name(stock_code: str) -> str:
    """从 dim_stock_all 查询股票名称，查不到时从 fact_position 兜底。"""
    try:
        conn = get_conn()
        cursor = conn.cursor()
        # 优先从 dim_stock_all（完整的股票基础表）查
        cursor.execute(
            "SELECT stock_name FROM dim_stock_all WHERE stock_code = %s",
            (stock_code,),
        )
        row = cursor.fetchone()
        if row and row.get("stock_name"):
            cursor.close()
            conn.close()
            return row["stock_name"]
        cursor.close()

        # fallback：从 fact_position 兜底（用户添加的持仓交易记录里有名称）
        cursor = conn.cursor()
        cursor.execute(
            "SELECT stock_name FROM fact_position WHERE stock_code = %s LIMIT 1",
            (stock_code,),
        )
        row = cursor.fetchone()
        cursor.close()
        conn.close()
        if row and row.get("stock_name"):
            return row["stock_name"]
    except Exception as e:
        logger.warning("get_stock_name error: %s", e)
    return stock_code


def fetch_db_klines(stock_code: str, limit: int = 500):
    """
    从本地 MySQL 获取日K线（已复权），返回 (name, klines) 列表。
    klines: [{date, open, high, low, close, volume}, ...]，时间正序。
    """
    name = get_stock_name(stock_code)
    try:
        conn = get_conn()
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT trade_date, open_price AS o, high AS h, low AS l,
                   close_price AS c, volume AS v
            FROM fact_stock_daily_history
            WHERE stock_code = %s
            ORDER BY trade_date ASC LIMIT %s
            """,
            (stock_code, limit),
        )
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        if not rows:
            return name, []
        klines = [
            {
                "date": str(r["trade_date"])[:10],
                "open": float(r["o"]),
                "close": float(r["c"]),
                "high": float(r["h"]),
                "low": float(r["l"]),
                "volume": int(r["v"]),
            }
            for r in rows
        ]
        return name, klines
    except Exception:
        logger.warning("fetch_db_klines failed for %s", name if 'name' in dir() else '?')
        return name, []
