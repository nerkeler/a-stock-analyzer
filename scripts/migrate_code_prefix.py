"""
migrate_code_prefix.py

将 fact_position / dim_position_current 中不带 sh/sz 前缀的 stock_code
统一加上前缀，合并重复记录（如 600403 + sh600403 → sh600403）。
"""

import os
import sys

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

import pymysql
from services.db import get_conn


def make_prefix(code: str) -> str:
    """bare code → sh/sz 前缀"""
    c = code.strip().lower()
    if c.startswith(("sz", "sh")):
        return code  # already prefixed
    if len(c) == 6 and c.isdigit():
        if c.startswith(("6", "9", "5")):
            return "sh" + c
        else:
            return "sz" + c
    return code


def migrate_fact_position(conn, cur):
    """迁移 fact_position 表"""
    # 找出所有不带前缀的 code
    cur.execute("""
        SELECT DISTINCT stock_code FROM fact_position
        WHERE stock_code NOT LIKE 'sh%' AND stock_code NOT LIKE 'sz%'
    """)
    bare_codes = [r["stock_code"] for r in cur.fetchall()]
    print(f"[fact_position] 需迁移的 bare code 数: {len(bare_codes)}: {bare_codes}")

    for bare in bare_codes:
        prefixed = make_prefix(bare)

        # 检查是否已存在带前缀的同支股票
        cur.execute("SELECT COUNT(*) AS cnt FROM fact_position WHERE stock_code=%s", (prefixed,))
        exists = cur.fetchone()["cnt"] > 0

        if exists:
            # 已有带前缀的记录 → 更新 bare 记录的 code 为带前缀
            print(f"  [merge] {bare} → {prefixed} (已存在同名带前缀记录)")
            cur.execute(
                "UPDATE fact_position SET stock_code=%s WHERE stock_code=%s",
                (prefixed, bare),
            )
        else:
            # 直接改前缀
            print(f"  [update] {bare} → {prefixed}")
            cur.execute(
                "UPDATE fact_position SET stock_code=%s WHERE stock_code=%s",
                (prefixed, bare),
            )

    conn.commit()
    cnt = cur.rowcount if bare_codes else 0
    print(f"[fact_position] 迁移完成，影响 {cnt} 行")


def migrate_dim_position_current(conn, cur):
    """迁移 dim_position_current 表（需要合并相同股票）"""
    cur.execute("""
        SELECT DISTINCT stock_code FROM dim_position_current
        WHERE stock_code NOT LIKE 'sh%' AND stock_code NOT LIKE 'sz%'
    """)
    bare_codes = [r["stock_code"] for r in cur.fetchall()]
    print(f"[dim_position_current] 需迁移的 bare code 数: {len(bare_codes)}: {bare_codes}")

    for bare in bare_codes:
        prefixed = make_prefix(bare)

        # 检查是否已存在带前缀的汇总
        cur.execute("SELECT COUNT(*) AS cnt FROM dim_position_current WHERE stock_code=%s", (prefixed,))
        exists = cur.fetchone()["cnt"] > 0

        if exists:
            # 已有汇总 → 合并 bare 的数据进去，然后删除 bare 行
            cur.execute(
                "SELECT net_volume, net_cost FROM dim_position_current WHERE stock_code=%s",
                (bare,),
            )
            bare_row = cur.fetchone()
            bare_vol = int(bare_row["net_volume"] or 0)
            bare_cost = float(bare_row["net_cost"] or 0)

            cur.execute(
                "SELECT net_volume, net_cost FROM dim_position_current WHERE stock_code=%s",
                (prefixed,),
            )
            prefixed_row = cur.fetchone()
            prefixed_vol = int(prefixed_row["net_volume"] or 0)
            prefixed_cost = float(prefixed_row["net_cost"] or 0)

            new_vol = bare_vol + prefixed_vol
            new_cost = bare_cost + prefixed_cost

            print(f"  [merge] {bare}(vol={bare_vol},cost={bare_cost}) + {prefixed}(vol={prefixed_vol},cost={prefixed_cost}) → vol={new_vol},cost={new_cost}")
            cur.execute(
                "UPDATE dim_position_current SET net_volume=%s, net_cost=%s WHERE stock_code=%s",
                (new_vol, new_cost, prefixed),
            )
            cur.execute(
                "DELETE FROM dim_position_current WHERE stock_code=%s",
                (bare,),
            )
        else:
            # 直接改前缀
            print(f"  [update] {bare} → {prefixed}")
            cur.execute(
                "UPDATE dim_position_current SET stock_code=%s WHERE stock_code=%s",
                (prefixed, bare),
            )

    conn.commit()
    print("[dim_position_current] 迁移完成")


def verify(conn, cur):
    """迁移后验证"""
    print("\n=== 迁移后验证 ===")
    cur.execute("SELECT stock_code, COUNT(*) AS cnt FROM fact_position GROUP BY stock_code ORDER BY stock_code")
    print("[fact_position] 分组统计:")
    for r in cur.fetchall():
        print(f"  {r['stock_code']:12s}: {r['cnt']} 条")

    cur.execute("SELECT stock_code, stock_name, net_volume, net_cost FROM dim_position_current ORDER BY stock_code")
    print("[dim_position_current]:")
    for r in cur.fetchall():
        print(f"  {r['stock_code']:12s} {r['stock_name']:12s} vol={r['net_volume']:>10} cost={r['net_cost']:>15}")


def main():
    conn = get_conn()
    cur = conn.cursor()

    print("=" * 60)
    print("开始迁移 stock_code 前缀...")
    print("=" * 60)

    migrate_fact_position(conn, cur)
    migrate_dim_position_current(conn, cur)
    verify(conn, cur)

    cur.close()
    conn.close()
    print("\n✅ 迁移完成!")


if __name__ == "__main__":
    main()
