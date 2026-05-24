-- AI 交易诊断缓存表
-- 用于缓存 AI 对操作分析的点评结果，避免重复调用 LLM API
CREATE TABLE IF NOT EXISTS fact_trade_ai_review (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    stock_code  VARCHAR(10)  NOT NULL COMMENT '股票代码（含 sh/sz 前缀）',
    period_hash VARCHAR(64)  NOT NULL COMMENT '交易数据哈希，用于判断是否需要重新分析',
    provider    VARCHAR(32)  NOT NULL DEFAULT 'deepseek' COMMENT 'AI 提供商标识',
    raw_response TEXT        COMMENT 'AI 返回的原始响应（JSON）',
    summary     TEXT         COMMENT '结构化摘要',
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_code_hash (stock_code, period_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;