"""复盘笔记 API 路由"""
import os
from flask import Blueprint, jsonify, request, send_from_directory
from config import REVIEW_DIR
from services.file_store import (
    _safe_path, _walk, _search, _read_file,
    _create_file, _update_file, _delete_path,
    _move_path, _upload_file, _get_meta, MAX_UPLOAD_SIZE,
)

review_bp = Blueprint("review", __name__, url_prefix="/api/review")


@review_bp.route("/search")
def search_notes():
    """全文搜索 GET /api/review/search?q=keyword"""
    q = request.args.get("q", "").strip()
    if not q or len(q) > 100:
        return jsonify([])
    results = _search(REVIEW_DIR, q, extensions=(".md", ".txt", ".md.bak"))
    # review 特定：去除 .bak 后缀
    for r in results:
        r["path"] = r["path"].replace(".bak", "")
    return jsonify(results)


@review_bp.route("", methods=["GET"])
def tree():
    """获取文件树"""
    os.makedirs(REVIEW_DIR, exist_ok=True)
    assets_dir = os.path.join(REVIEW_DIR, "assets")
    os.makedirs(assets_dir, exist_ok=True)
    return jsonify(_walk(REVIEW_DIR))


@review_bp.route("", methods=["POST"])
def create():
    """创建文件或目录"""
    name = request.json.get("name", "").strip()
    path = request.json.get("path", "").strip()
    kind = request.json.get("type", "file")
    if not name:
        return jsonify({"error": "Name is required"}), 400
    try:
        rel_path = path if path and path != "/" else ""
        result = _create_file(REVIEW_DIR, name, rel_path, kind)
        return jsonify({"path": result["path"]})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except FileExistsError:
        return jsonify({"error": "Already exists"}), 409


@review_bp.route("/<path:file_path>", methods=["GET"])
def read(file_path):
    """读取文件内容"""
    try:
        result = _read_file(REVIEW_DIR, file_path)
        return jsonify(result)
    except FileNotFoundError:
        return jsonify({"error": "File not found"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@review_bp.route("/<path:file_path>", methods=["PUT"])
def update(file_path):
    """写入文件内容"""
    try:
        result = _update_file(REVIEW_DIR, file_path, request.json.get("content", ""))
        return jsonify(result)
    except FileNotFoundError:
        return jsonify({"error": "File not found"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@review_bp.route("/<path:file_path>", methods=["DELETE"])
def delete(file_path):
    """删除文件或目录"""
    try:
        result = _delete_path(REVIEW_DIR, file_path)
        return jsonify({"deleted": result["path"]})
    except FileNotFoundError:
        return jsonify({"error": "Not found"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@review_bp.route("/rename", methods=["POST"])
def rename():
    """重命名（使用 _move_path）"""
    old = request.json.get("old_path", "")
    new = request.json.get("new_path", "")
    if not old or not new:
        return jsonify({"error": "Missing paths"}), 400
    try:
        result = _move_path(REVIEW_DIR, old, new)
        return jsonify(result)
    except FileNotFoundError:
        return jsonify({"error": "Source not found"}), 404
    except FileExistsError:
        return jsonify({"error": "Target already exists"}), 409
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@review_bp.route("/move", methods=["POST"])
def move():
    """移动文件/目录"""
    old = request.json.get("old_path", "")
    new = request.json.get("new_path", "")
    if not old or not new:
        return jsonify({"error": "Missing paths"}), 400
    try:
        result = _move_path(REVIEW_DIR, old, new)
        return jsonify(result)
    except FileNotFoundError:
        return jsonify({"error": "Source not found"}), 404
    except FileExistsError:
        return jsonify({"error": "Target already exists"}), 409
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@review_bp.route("/upload", methods=["POST"])
@review_bp.route("/upload/<path:subdir>", methods=["POST"])
def upload(subdir=None):
    """上传文件（无大小/类型校验）"""
    os.makedirs(REVIEW_DIR, exist_ok=True)
    assets_dir = os.path.join(REVIEW_DIR, "assets")
    os.makedirs(assets_dir, exist_ok=True)
    target_rel = "assets"
    if subdir:
        safe_sub = os.path.normpath(os.path.join(assets_dir, subdir))
        if not safe_sub.startswith(assets_dir):
            return jsonify({"error": "Invalid path"}), 400
        os.makedirs(safe_sub, exist_ok=True)
        target_rel = os.path.relpath(safe_sub, REVIEW_DIR)
    try:
        result = _upload_file(REVIEW_DIR, target_rel, "/api/review/assets/", validate=False)
        return jsonify(result)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400


@review_bp.route("/assets/<path:asset_path>", methods=["GET"])
def assets(asset_path):
    """静态文件服务"""
    safe = os.path.normpath(os.path.join(REVIEW_DIR, "assets", asset_path))
    if not safe.startswith(os.path.join(REVIEW_DIR, "assets")) or not os.path.isfile(safe):
        return "Not found", 404
    return send_from_directory(os.path.join(REVIEW_DIR, "assets"), asset_path)