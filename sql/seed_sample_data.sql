-- ============================================================
-- Seed Sample Data for A-Stock Analyzer
-- This script inserts realistic but FAKE trading data for demo
-- and development purposes.
-- Run after all table creation scripts have been executed.
-- ============================================================

-- ------------------------------------------------------------
-- 1. app_config - Application Configuration
-- ------------------------------------------------------------
INSERT INTO `app_config` (`config_key`, `config_value`, `updated_at`) VALUES
('initial_capital', '500000.00', '2025-01-01 09:00:00')
ON DUPLICATE KEY UPDATE `config_value` = VALUES(`config_value`);

-- ------------------------------------------------------------
-- 2. fact_cash_flow - Cash Flow Records
-- Columns: flow_date, type (DEPOSIT/WITHDRAW), amount, note
-- ------------------------------------------------------------
INSERT INTO `fact_cash_flow` (`flow_date`, `type`, `amount`, `note`, `created_at`) VALUES
('2025-01-01', 'DEPOSIT', 500000.00, '初始入金', '2025-01-01 09:00:00'),
('2026-03-15', 'DEPOSIT', 50000.00, '追加投资', '2026-03-15 09:30:00');

-- ------------------------------------------------------------
-- 3. fact_position - Position / Trade Records (8 records)
-- Columns: stock_code, stock_name, trade_type(BUY/SELL),
--          price, volume, trade_date, note, commission, stamp_duty
-- ------------------------------------------------------------
INSERT INTO `fact_position` (
    `stock_code`, `stock_name`, `trade_type`, `price`,
    `volume`, `trade_date`, `note`, `created_at`,
    `commission`, `stamp_duty`
) VALUES
-- Trade 1: Buy 贵州茅台 (sh600519) on 2025-06-10
('sh600519', '贵州茅台', 'BUY', 1880.000, 100, '2025-06-10',
 '回调买入白酒龙头', '2025-06-10 09:30:00', 18.80, 0.00),

-- Trade 1: Partial sell 贵州茅台 (sh600519) on 2025-07-15
('sh600519', '贵州茅台', 'SELL', 1920.500, 50, '2025-07-15',
 '部分止盈', '2025-07-15 10:00:00', 9.60, 48.01),

-- Trade 2: Buy 宁德时代 (sz300750) on 2025-08-20
('sz300750', '宁德时代', 'BUY', 245.600, 500, '2025-08-20',
 '新能源汽车板块布局', '2025-08-20 09:35:00', 12.28, 0.00),

-- Trade 3: Buy 平安银行 (sz000001) on 2025-09-05
('sz000001', '平安银行', 'BUY', 14.200, 2000, '2025-09-05',
 '银行板块低估值机会', '2025-09-05 09:40:00', 2.84, 0.00),

-- Trade 4: Buy 浦发银行 (sh600000) on 2025-10-08
('sh600000', '浦发银行', 'BUY', 8.950, 3000, '2025-10-08',
 '银行板块配置', '2025-10-08 09:25:00', 2.69, 0.00),

-- Trade 2: Partial sell 宁德时代 on 2026-01-10
('sz300750', '宁德时代', 'SELL', 268.300, 200, '2026-01-10',
 '获利了结部分仓位', '2026-01-10 10:15:00', 5.37, 26.83),

-- Trade 1: Full sell 贵州茅台 on 2026-03-05
('sh600519', '贵州茅台', 'SELL', 1980.000, 50, '2026-03-05',
 '清仓剩余仓位', '2026-03-05 09:50:00', 9.90, 49.50),

-- Trade 5: Buy 海康威视 (sz002415) on 2026-04-12
('sz002415', '海康威视', 'BUY', 32.800, 1000, '2026-04-12',
 'AI安防概念布局', '2026-04-12 09:30:00', 3.28, 0.00);

-- ------------------------------------------------------------
-- 4. fact_asset_daily - Daily Asset Records
-- Insert a few sample daily snapshots (not required by default)
-- ------------------------------------------------------------
INSERT INTO `fact_asset_daily` (`record_date`, `cash`, `stock_value`, `total_asset`, `daily_pnl`, `total_pnl`) VALUES
('2025-01-01', 500000.00, 0.00, 500000.00, 0.00, 0.00),
('2025-06-10', 312000.00, 188000.00, 500000.00, 0.00, 0.00),
('2025-07-15', 408025.00, 96025.00, 504050.00, 4050.00, 4050.00),
('2026-03-05', 406891.00, 99000.00, 505891.00, 1841.00, 5891.00)
ON DUPLICATE KEY UPDATE `cash` = VALUES(`cash`);

-- ============================================================
-- End of seed sample data
-- ============================================================