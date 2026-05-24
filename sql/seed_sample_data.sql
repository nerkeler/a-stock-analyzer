-- ============================================================
-- Seed Sample Data for A-Stock Analyzer
-- This script inserts realistic but FAKE trading data for demo
-- and development purposes.
-- ============================================================

USE a_stock_analyzer;

-- ------------------------------------------------------------
-- 1. app_config - Application Configuration
-- ------------------------------------------------------------
INSERT INTO `app_config` (`config_key`, `config_value`, `config_desc`, `created_at`, `updated_at`) VALUES
('initial_capital', '500000.00', '初始本金（元）', '2025-01-01 09:00:00', '2025-01-01 09:00:00');

-- ------------------------------------------------------------
-- 2. fact_cash_flow - Cash Flow Records
-- ------------------------------------------------------------
INSERT INTO `fact_cash_flow` (`trade_date`, `amount`, `flow_type`, `remark`, `created_at`) VALUES
('2025-01-01', 500000.00, 'deposit', '初始入金', '2025-01-01 09:00:00'),
('2026-03-15', 50000.00, 'deposit', '追加投资', '2026-03-15 09:30:00');

-- ------------------------------------------------------------
-- 3. fact_position - Position / Trade Records (5 fake trades)
-- ------------------------------------------------------------
INSERT INTO `fact_position` (
    `stock_code`, `stock_name`, `trade_date`, `direction`,
    `price`, `volume`, `amount`, `commission`, `tax`,
    `pnl`, `pnl_rate`, `status`, `remark`, `created_at`, `updated_at`
) VALUES
-- Trade 1: Buy 浦发银行 (sh600000) on 2025-06-10, sold on 2025-09-12 with profit
('sh600000', '浦发银行', '2025-06-10', 'buy', 7.52, 5000, 37600.00, 18.80, 0.00, NULL, NULL, 'open', '趋势跟踪信号入场，银行板块回暖', '2025-06-10 09:35:00', '2025-06-10 09:35:00'),

-- Trade 2: Buy 平安银行 (sz000001) on 2025-08-05, still holding
('sz000001', '平安银行', '2025-08-05', 'buy', 11.86, 3000, 35580.00, 17.79, 0.00, NULL, NULL, 'open', '均线金叉买入，中线持有', '2025-08-05 10:12:00', '2025-08-05 10:12:00'),

-- Trade 3: Buy 宁德时代 (sz300750) on 2025-11-20, sold on 2026-02-10 with loss
('sz300750', '宁德时代', '2025-11-20', 'buy', 245.60, 200, 49120.00, 24.56, 0.00, NULL, NULL, 'closed', '新能源政策利好追入，后破位止损', '2025-11-20 14:05:00', '2025-11-20 14:05:00'),

-- Trade 4: Buy 贵州茅台 (sh600519) on 2026-01-08, sold on 2026-04-18 with profit
('sh600519', '贵州茅台', '2026-01-08', 'buy', 1580.00, 100, 158000.00, 79.00, 0.00, NULL, NULL, 'closed', '白酒板块回调企稳，抄底买入', '2026-01-08 09:30:00', '2026-01-08 09:30:00'),

-- Trade 5: Buy 海康威视 (sz002415) on 2026-03-01, still holding
('sz002415', '海康威视', '2026-03-01', 'buy', 34.28, 1500, 51420.00, 25.71, 0.00, NULL, NULL, 'open', '安防龙头，AI概念催化，中线布局', '2026-03-01 11:20:00', '2026-03-01 11:20:00');

-- Update closed positions with P&L
-- Trade 3: 宁德时代 sold on 2026-02-10 at 215.30
INSERT INTO `fact_position` (
    `stock_code`, `stock_name`, `trade_date`, `direction`,
    `price`, `volume`, `amount`, `commission`, `tax`,
    `pnl`, `pnl_rate`, `status`, `remark`, `created_at`, `updated_at`
) VALUES
('sz300750', '宁德时代', '2026-02-10', 'sell', 215.30, 200, 43060.00, 21.53, 43.06, -6124.59, -12.47, 'closed', '跌破MA60止损出场，亏损确认', '2026-02-10 14:50:00', '2026-02-10 14:50:00'),

-- Trade 4: 贵州茅台 sold on 2026-04-18 at 1720.00
('sh600519', '贵州茅台', '2026-04-18', 'sell', 1720.00, 100, 172000.00, 86.00, 172.00, 13663.00, 8.65, 'closed', '目标位止盈，盈利落袋为安', '2026-04-18 10:15:00', '2026-04-18 10:15:00'),

-- Trade 1: 浦发银行 sold on 2025-09-12 at 8.15
('sh600000', '浦发银行', '2025-09-12', 'sell', 8.15, 5000, 40750.00, 20.38, 40.75, 3069.87, 8.16, 'closed', '银行板块高位减仓，盈利了结', '2025-09-12 13:20:00', '2025-09-12 13:20:00');

-- ============================================================
-- End of seed sample data
-- ============================================================