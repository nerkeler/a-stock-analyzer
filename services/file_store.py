"""共享文件 CRUD 操作模块
提供目录遍历、全文搜索、文件读写/创建/更新/删除/移动/上传等功能。
所有路径操作均通过 _safe_path 防止路径穿越。
"""
import os
import uuid
import shutil
from datetime import datetime
from flask import request

MAX_UPLOAD_SIZE = 10 * 1024 * 1024  # 10MB


def _safe_path(base, rel):
    """安全路径校验：防路径穿越"""
    full = os.path.normpath(os.path.join(base, rel))
    if not full.startswith(os.path.normpath(base)):
        raise ValueError("Path traversal detected")
    return full


def _get_meta(filepath):
    """获取文件元数据：创建时间、修改时间、大小"""
    try:
        stat = os.stat(filepath)
        ctime = datetime.fromtimestamp(stat.st_ctime).isoformat()
        mtime = datetime.fromtimestamp(stat.st_mtime).isoformat()
        size = stat.st_size
        return {"created_at": ctime, "updated_at": mtime, "size": size}
    except Exception:
        return {}


def _walk(base_dir, rel_path=""):
    """目录遍历，返回文件/目录树（含元数据）"""
    items = []
    if not os.path.isdir(base_dir):
        return items
    for name in sorted(os.listdir(base_dir)):
        full = os.path.join(base_dir, name)
        rel = os.path.join(rel_path, name) if rel_path else name
        if os.path.isdir(full):
            items.append({
                "name": name, "type": "dir", "path": rel,
                "children": _walk(full, rel),
            })
        else:
            # 跳过版本备份文件 *.v{timestamp}.bak
            if name.endswith(".bak"):
                continue
            meta = _get_meta(full)
            items.append({"name": name, "type": "file", "path": rel, **meta})
    return items


def _search(base_dir, q, max_results=30, extensions=(".md", ".txt")):
    """全文搜索，返回匹配文件列表（含摘要片段和元数据）"""
    results = []
    for root, _dirs, files in os.walk(base_dir):
        for fname in files:
            if not fname.endswith(extensions):
                continue
            fpath = os.path.join(root, fname)
            rel = os.path.relpath(fpath, base_dir)
            try:
                with open(fpath, encoding="utf-8", errors="replace") as f:
                    content = f.read(5000)  # 只读前 5KB
                if q.lower() in content.lower():
                    idx = content.lower().index(q.lower())
                    start = max(0, idx - 60)
                    end = min(len(content), idx + len(q) + 60)
                    snippet = content[start:end]
                    if start > 0:
                        snippet = "…" + snippet
                    if end < len(content):
                        snippet += "…"
                    meta = _get_meta(fpath)
                    results.append({
                        "path": rel,
                        "name": fname,
                        "snippet": snippet.strip(),
                        **meta,
                    })
            except Exception:
                continue
    return results[:max_results]


def _read_file(base_dir, file_path):
    """安全读取文件内容，返回 content + path + meta"""
    safe = _safe_path(base_dir, file_path)
    if not os.path.isfile(safe):
        raise FileNotFoundError("File not found")
    with open(safe, encoding="utf-8") as f:
        content = f.read()
    meta = _get_meta(safe)
    return {"content": content, "path": file_path, **meta}


def _create_file(base_dir, name, path="", kind="file"):
    """创建文件或目录"""
    parent = _safe_path(base_dir, path) if path else base_dir
    os.makedirs(parent, exist_ok=True)
    target = os.path.join(parent, name)
    if os.path.exists(target):
        raise FileExistsError("Already exists")
    if kind == "dir":
        os.makedirs(target, exist_ok=True)
    else:
        with open(target, "w", encoding="utf-8") as f:
            f.write("")
    rel_path = os.path.join(path, name) if path else name
    return {"path": rel_path}


def _update_file(base_dir, file_path, content):
    """写入文件内容"""
    safe = _safe_path(base_dir, file_path)
    if not os.path.isfile(safe):
        raise FileNotFoundError("File not found")
    with open(safe, "w", encoding="utf-8") as f:
        f.write(content)
    return {"path": file_path}


def _delete_path(base_dir, file_path):
    """删除文件或目录"""
    safe = _safe_path(base_dir, file_path)
    if not os.path.exists(safe):
        raise FileNotFoundError("Not found")
    if os.path.isdir(safe):
        shutil.rmtree(safe)
    else:
        os.remove(safe)
    return {"path": file_path}


def _move_path(base_dir, old_path, new_path):
    """重命名/移动文件或目录"""
    old_full = _safe_path(base_dir, old_path)
    new_full = _safe_path(base_dir, new_path)
    if not os.path.exists(old_full):
        raise FileNotFoundError("Source not found")
    if os.path.exists(new_full) and old_full != new_full:
        raise FileExistsError("Target already exists")
    os.makedirs(os.path.dirname(new_full), exist_ok=True)
    shutil.move(old_full, new_full)
    return {"old_path": old_path, "new_path": new_path}


def _upload_file(base_dir, target_rel, url_prefix, validate=True):
    """处理文件上传

    参数：
        base_dir   - 根目录（用于路径安全校验）
        target_rel - 目标子目录（相对于 base_dir）
        url_prefix - 返回 URL 的前缀
        validate   - 是否校验文件大小和扩展名（默认 True）
    返回：
        {"url": ..., "filename": ...}
    抛出：
        ValueError - 文件缺失/过大/类型不允许/路径穿越
    """
    safe_dir = _safe_path(base_dir, target_rel)
    os.makedirs(safe_dir, exist_ok=True)

    file = request.files.get("file")
    if not file:
        raise ValueError("No file")

    if validate:
        # 文件大小校验
        file.seek(0, os.SEEK_END)
        size = file.tell()
        file.seek(0)
        if size > MAX_UPLOAD_SIZE:
            raise ValueError(f"File too large (max {MAX_UPLOAD_SIZE // 1024 // 1024}MB)")

        # 文件类型校验
        ext = (os.path.splitext(file.filename or "")[1] or ".png").lower()
        allowed = {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp"}
        if ext not in allowed:
            raise ValueError(f"File type {ext} not allowed")
    else:
        ext = os.path.splitext(file.filename or "")[1] or ".png"

    filename = f"{uuid.uuid4().hex}{ext}"
    file.save(os.path.join(safe_dir, filename))
    return {"url": f"{url_prefix}{filename}", "filename": filename}