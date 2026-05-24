import axios from 'axios'

const API_BASE = '/api'

const api = axios.create({
  baseURL: API_BASE,
  timeout: 15000,
})

// 请求拦截器，自动注入 mcp-session-id
api.interceptors.request.use(config => {
  return config
})

// 响应拦截器，统一错误处理
api.interceptors.response.use(
  res => res,
  err => {
    if (err.code === 'ECONNABORTED') {
      return Promise.reject({ __error: 'TIMEOUT', message: '请求超时，请重试' })
    }
    if (err.response) {
      const status = err.response.status
      if (status === 401) return Promise.reject({ __error: 'AUTH', message: '未授权' })
      if (status === 403) return Promise.reject({ __error: 'FORBIDDEN', message: '无权限' })
      if (status === 404) return Promise.reject({ __error: 'NOT_FOUND', message: '数据不存在' })
      if (status >= 500) return Promise.reject({ __error: 'SERVER', message: '服务器异常' })
    }
    if (err.__error) return Promise.reject(err)
    return Promise.reject({ __error: 'NETWORK', message: '网络异常，请检查连接' })
  }
)

// 通用请求包装器，自动重试 maxRetries 次
async function requestWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: any
  for (let i = 0; i <= maxRetries; i++) {
    try {
      return await fn()
    } catch (err: any) {
      lastErr = err
      // 网络错误才重试，业务错误不重试
      if (err.__error === 'NETWORK' || err.__error === 'TIMEOUT') {
        if (i < maxRetries) continue
      }
      break
    }
  }
  throw lastErr
}

export const indexApi = {
  getIndices: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/index')
      return res.data.indices || []
    })
  },
  getHotSectors: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/index')
      return res.data.sectors || []
    })
  },
  getIndexKLine: async (code: string, period: string = 'daily') => {
    return requestWithRetry(async () => {
      const res = await api.get(`/index/${code}/kline?period=${period}`)
      return res.data?.klines || []
    })
  },
}

export const dailyApi = {
  getList: async (page = 1, pageSize = 20) => {
    return requestWithRetry(async () => {
      const res = await api.get(`/daily?page=${page}&page_size=${pageSize}`)
      return res.data // { total, page, page_size, data: [...] }
    })
  },
  getDetail: async (reportId: string) => {
    return requestWithRetry(async () => {
      const res = await api.get(`/daily/${reportId}`)
      return res.data
    })
  },
}

export const stockApi = {
  getKLine: async (code: string, period: string = 'daily') => {
    return requestWithRetry(async () => {
      const res = await api.get(`/stock/${code}?period=${period}`)
      if (Array.isArray(res.data)) return res.data
      if (res.data?.klines) return res.data // 新格式: {name, code, klines}
      return []
    })
  },
  getStockInfo: async (code: string) => {
    return requestWithRetry(async () => {
      const res = await api.get(`/stock/${code}/info`)
      return res.data || null
    })
  },
  getSignals: async (code: string, period: string = 'daily') => {
    return requestWithRetry(async () => {
      const res = await api.get(`/stock/${code}/signals?period=${period}`)
      return res.data // { signals: [...], summary: {total, triggered, bullish, bearish} }
    })
  },
}

export const shortPickApi = {
  getList: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/short')
      return res.data
    })
  },
}

export const moneyRankApi = {
  getList: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/money')
      return res.data
    })
  },
}

export const reportApi = {
  getChartData: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/report/chart_data')
      return res.data // [{trade_date, report_type, up_count, down_count, limit_up, limit_down, avg_change_pct}, ...]
    })
  },
}

// ── 持仓分析 ────────────────────────────────────────────────────────────
export const positionApi = {
  /** 持仓列表 + 汇总 */
  getPositions: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/position/base')
      return res.data // { positions: Position[], summary: Summary }
    })
  },
  /** 资产曲线 + 大盘对比 */
  getAssets: async (days = 90) => {
    return requestWithRetry(async () => {
      const res = await api.get(`/position/assets?days=${days}`)
      return res.data // { history: AssetRecord[], initialCapital: number, latest: AssetRecord }
    })
  },
  getBenchmark: async (days = 90) => {
    return requestWithRetry(async () => {
      const res = await api.get(`/position/assets/benchmark?days=${days}`)
      return res.data // [{ t: string, v: number }]
    })
  },
  getAssetSummary: async (period: 'monthly' | 'quarterly') => {
    return requestWithRetry(async () => {
      const res = await api.get(`/position/assets/summary?period=${period}`)
      return res.data // AssetRecord[]
    })
  },
  setInitCapital: async (amount: number) => {
    return requestWithRetry(async () => {
      const res = await api.post('/position/assets/init', { amount })
      return res.data
    })
  },
  refreshAssets: async () => {
    return requestWithRetry(async () => {
      const res = await api.post('/position/assets/refresh')
      return res.data
    })
  },
  /** 操作分析 */
  getOperationAnalysis: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/position/operation-analysis')
      return res.data // AnalysisSummary
    })
  },
  getAiReview: async (code: string) => {
    return requestWithRetry(async () => {
      const res = await api.post('/position/ai-review', { code })
      return res.data // { review: string }
    })
  },
  getAiProviders: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/position/ai-providers')
      return res.data // AIProvider[]
    })
  },
  saveAiProviders: async (providers: any[]) => {
    return requestWithRetry(async () => {
      const res = await api.post('/position/ai-providers', providers)
      return res.data
    })
  },
  /** 出入金管理 */
  getCashFlows: async () => {
    return requestWithRetry(async () => {
      const res = await api.get('/position/cash-flows')
      return res.data // CashFlow[]
    })
  },
  addCashFlow: async (data: { flow_date: string; type: 'DEPOSIT' | 'WITHDRAW'; amount: number; note?: string }) => {
    return requestWithRetry(async () => {
      const res = await api.post('/position/cash-flow', data)
      return res.data
    })
  },
  deleteCashFlow: async (id: number) => {
    return requestWithRetry(async () => {
      const res = await api.delete(`/position/cash-flow/${id}`)
      return res.data
    })
  },
}
