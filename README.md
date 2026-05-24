# A-Stock Analyzer (a-stock-analyzer)

> 开源A股量化分析平台 | Open-Source A-Share Quantitative Analysis Platform

## 📖 Description

A-Stock Analyzer is an open-source A-share quantitative analysis platform that provides **real-time market monitoring**, **portfolio tracking**, a **backtesting engine**, and **AI-powered trading insights**. Designed for individual investors and quantitative researchers interested in the Chinese A-share market.

---

## ✨ Features

- 📊 **Dashboard** — Real-time market overview with key indices and heatmaps
- 📋 **Daily Reports** — Automated daily market analysis and summary reports
- 📈 **K-Line Charts** — Interactive candlestick charts powered by lightweight-charts
- 💼 **Portfolio Management** — Track positions, P&L, and allocation across accounts
- 🔬 **Backtest Engine** — Run historical simulations with 18 built-in quant strategies
- 🤖 **AI Diagnosis** — AI-powered analysis and insights for individual stocks
- 📝 **Notes & Review** — Daily trading notes and strategy review system
- 🔍 **Stock Screener** — Multi-factor stock screening with custom filters
- 🏭 **Sector Analysis** — Industry rotation and sector performance tracking

---

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Python / Flask |
| Frontend | React / TypeScript / Ant Design |
| Database | MySQL |
| Charts | lightweight-charts (TradingView) |
| Strategies | 18 quantitative strategies |

---

## 🚀 Quick Start

### Prerequisites
- Python 3.10+
- Node.js 18+
- MySQL 8.0+

### Setup

```bash
# 1. Create Python virtual environment
python3 -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate

# 2. Install Python dependencies
pip install -r requirements.txt

# 3. Create MySQL database
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS a_stock_analyzer CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

# 4. Run SQL schema migrations
mysql -u root -p a_stock_analyzer < sql/schema.sql

# 5. (Optional) Seed sample data
mysql -u root -p a_stock_analyzer < sql/seed_sample_data.sql

# 6. Install frontend dependencies
cd frontend
npm install

# 7. Start frontend dev server
npm run dev

# 8. In a separate terminal, start the backend
cd ..
source venv/bin/activate
python app.py
```

Then open http://localhost:3000 in your browser.

---

## 📁 Project Structure

```
a-stock-analyzer/
├── app.py                  # Flask application entry point
├── config.py               # Configuration management
├── requirements.txt        # Python dependencies
├── .env                    # Environment variables (not committed)
├── .gitignore              # Git ignore rules
├── LICENSE                 # MIT License
├── README.md               # This file
│
├── backend/                # Backend modules
│   ├── api/                # RESTful API routes
│   ├── engine/             # Backtest engine & strategy library
│   ├── model/              # Database models & ORM
│   ├── service/            # Business logic services
│   ├── strategy/           # 18 quant strategy implementations
│   └── utils/              # Utility functions
│
├── frontend/               # React/TypeScript frontend
│   ├── src/
│   │   ├── components/     # Reusable UI components
│   │   ├── pages/          # Page views (Dashboard, Reports, etc.)
│   │   ├── services/       # API service layer
│   │   └── utils/          # Frontend utilities
│   └── package.json
│
├── notes/                  # User trading notes (markdown)
│   ├── trading-notes/      # System-level trading notes
│   └── market-analysis/    # Daily market review notes
│
├── review/                 # Strategy review documents
│
├── sql/                    # Database scripts
│   ├── schema.sql          # Table DDL
│   └── seed_sample_data.sql  # Sample data seed
│
└── docs/                   # Documentation
```

---

## 📡 API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/dashboard` | Get dashboard overview data |
| GET | `/api/v1/daily-report` | Get latest daily market report |
| GET | `/api/v1/kline/:code` | Get k-line data for a stock |
| GET | `/api/v1/portfolio` | Get current portfolio summary |
| GET | `/api/v1/positions` | Get all open positions |
| POST | `/api/v1/trade` | Record a new trade |
| GET | `/api/v1/backtest/:strategy` | Run backtest for a strategy |
| GET | `/api/v1/ai-diagnosis/:code` | Get AI diagnosis for a stock |
| GET | `/api/v1/notes` | List all trading notes |
| POST | `/api/v1/notes` | Create a new note |
| GET | `/api/v1/screener` | Stock screener with filters |
| GET | `/api/v1/sectors` | Get sector performance data |
| GET | `/api/v1/strategies` | List all available strategies |
| GET | `/api/v1/cash-flow` | Get cash flow records |
| GET | `/api/v1/config` | Get application configuration |

---

## 📜 License

This project is licensed under the **MIT License**. See the [LICENSE](LICENSE) file for details.

---

## 🙏 Credits & Disclaimer

**Credits**
- Built with [Flask](https://flask.palletsprojects.com/), [React](https://react.dev/), [Ant Design](https://ant.design/), and [lightweight-charts](https://github.com/tradingview/lightweight-charts)
- Inspired by the open-source quantitative finance community

**Disclaimer**
> ⚠️ **This software is for educational and research purposes only.** It is not financial advice. Stock trading involves risk of financial loss. The strategies and analyses provided by this platform should not be considered as recommendations to buy, sell, or hold any securities. Always conduct your own research and consult with a licensed financial advisor before making investment decisions.