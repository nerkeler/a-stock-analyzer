-- 持仓/交易记录表
CREATE TABLE IF NOT EXISTS fact_position (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  stock_code    VARCHAR(10)     NOT NULL COMMENT '股票代码（含前缀，如 sh600000）',
  stock_name    VARCHAR(50)     NOT NULL COMMENT '股票名称',
  trade_type    ENUM('BUY','SELL') NOT NULL COMMENT '买入/卖出',
  price         DECIMAL(10,3)   NOT NULL COMMENT '成交价',
  volume        INT             NOT NULL COMMENT '成交量（股）',
  trade_date    DATE            NOT NULL COMMENT '交易日期',
  note          VARCHAR(255)    DEFAULT '' COMMENT '备注',
  created_at    TIMESTAMP       NULL DEFAULT CURRENT_TIMESTAMP,
  commission    DECIMAL(10,2)   DEFAULT NULL COMMENT '佣金',
  stamp_duty    DECIMAL(10,2)   DEFAULT NULL COMMENT '印花税',
  INDEX idx_stock (stock_code),
  INDEX idx_date (trade_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 应用配置表
CREATE TABLE IF NOT EXISTS app_config (
  config_key    VARCHAR(64)     NOT NULL PRIMARY KEY,
  config_value  TEXT            NOT NULL,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 当前持仓视图（基于 fact_position 实时计算）
CREATE OR REPLACE VIEW dim_position_current AS
SELECT
  fp.stock_code,
  fp.stock_name,
  (SUM(CASE WHEN fp.trade_type = 'BUY'  THEN fp.volume ELSE 0 END) -
   SUM(CASE WHEN fp.trade_type = 'SELL' THEN fp.volume ELSE 0 END)) AS net_volume,
  (SUM(CASE WHEN fp.trade_type = 'BUY'  THEN fp.price * fp.volume ELSE 0 END) -
   SUM(CASE WHEN fp.trade_type = 'SELL' THEN fp.price * fp.volume ELSE 0 END)) AS net_cost
FROM fact_position fp
GROUP BY fp.stock_code, fp.stock_name
HAVING net_volume > 0;