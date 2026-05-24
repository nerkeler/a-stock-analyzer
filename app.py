"""
Flask 应用入口
职责：创建 app 实例，注册所有 Blueprint，提供纯 API 服务
所有业务逻辑已拆分到 services/ 和 routes/
"""
from flask import Flask, jsonify, abort
import os

# ── Flask 实例 ──────────────────────────────────────────
app = Flask(__name__)

# ── 注册全局错误处理器 ─────────────────────────────────
from services.errors import register_error_handlers
register_error_handlers(app)

# ── 纯 API，静态文件由前端服务器托管 ───────────────────


@app.route("/<path:path>")
def api_gateway(path):
    if not path.startswith("api/"):
        return jsonify({"error": "not found"}), 404
    abort(404)


# ── 注册 Blueprint ──────────────────────────────────────
from routes import (
    notes_bp, review_bp, index_bp,
    daily_bp, stock_bp, sector_bp, search_bp,
    position_bp, stockpick_bp, backtest_bp,
    short_score_bp,
)

app.register_blueprint(notes_bp)
app.register_blueprint(review_bp)
app.register_blueprint(index_bp)
app.register_blueprint(daily_bp)
app.register_blueprint(stock_bp)
app.register_blueprint(sector_bp)
app.register_blueprint(search_bp)
app.register_blueprint(position_bp)
app.register_blueprint(stockpick_bp)
app.register_blueprint(backtest_bp)
app.register_blueprint(short_score_bp)


# ── 启动 ────────────────────────────────────────────────
if __name__ == "__main__":
    port = int(os.environ.get("FLASK_PORT", "5555"))
    app.run(host="0.0.0.0", port=port, debug=False)
