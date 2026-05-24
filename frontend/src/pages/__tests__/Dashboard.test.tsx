/**
 * 前端组件测试
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'

describe('前端组件基础测试', () => {
  it('测试框架正常', () => {
    expect(1 + 1).toBe(2)
  })

  it('package.json 可读且依赖完整', () => {
    const content = readFileSync('../package.json', 'utf-8')
    const pkg = JSON.parse(content)
    expect(pkg.name).toBe('stock-report-frontend')
    expect(pkg.dependencies).toHaveProperty('react')
    expect(pkg.dependencies).toHaveProperty('antd')
    expect(pkg.dependencies).toHaveProperty('echarts')
  })

  it('测试工具已安装', () => {
    const content = readFileSync('../package.json', 'utf-8')
    const pkg = JSON.parse(content)
    expect(pkg.devDependencies).toHaveProperty('vitest')
    expect(pkg.devDependencies).toHaveProperty('@testing-library/react')
  })
})