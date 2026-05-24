-- 资金流水表
CREATE TABLE IF NOT EXISTS fact_cash_flow (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  flow_date   DATE        NOT NULL COMMENT '流水日期',
  type        VARCHAR(20) NOT NULL COMMENT 'DEPOSIT=入金, WITHDRAW=出金',
  amount      DECIMAL(20,2) NOT NULL COMMENT '金额',
  note        VARCHAR(500) DEFAULT '' COMMENT '备注',
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_flow_date (flow_date),
  INDEX idx_type (type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;