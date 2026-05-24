"""
统一错误处理模块
供所有 API 路由和服务使用，保证错误响应格式一致。
"""
from flask import jsonify


ERROR_CODES = {
    "NOT_FOUND": (404, "资源不存在"),
    "BAD_REQUEST": (400, "请求参数错误"),
    "DB_ERROR": (500, "数据库异常"),
    "FETCH_ERROR": (502, "外部数据源获取失败"),
    "TIMEOUT": (504, "请求超时"),
    "INTERNAL": (500, "服务器内部错误"),
}


def api_error(message: str = "服务器内部错误", status: int = 500, code: str = None):
    """
    返回统一格式的错误 JSON。

    :param message: 错误描述
    :param status: HTTP 状态码
    :param code: 错误代码（可选）
    """
    resp = {"error": message}
    if code:
        resp["code"] = code
    return jsonify(resp), status


def register_error_handlers(app):
    """注册全局 Flask 错误处理器"""

    @app.errorhandler(400)
    def bad_request(e):
        return jsonify({"error": "请求参数错误", "code": "BAD_REQUEST"}), 400

    @app.errorhandler(404)
    def not_found(e):
        return jsonify({"error": "资源不存在", "code": "NOT_FOUND"}), 404

    @app.errorhandler(405)
    def method_not_allowed(e):
        return jsonify({"error": "请求方法不允许", "code": "METHOD_NOT_ALLOWED"}), 405

    @app.errorhandler(500)
    def internal_error(e):
        return jsonify({"error": "服务器内部错误", "code": "INTERNAL"}), 500

    @app.errorhandler(Exception)
    def unhandled(e):
        # 生产环境不泄露细节
        return jsonify({"error": "服务器内部错误", "code": "INTERNAL"}), 500
