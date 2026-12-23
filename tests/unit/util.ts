import { defaultConfig, newTab } from '../../src/main/config'
import type { Config } from '../../src/shared/types'
/** 預設設定加上一個 4 格的分頁（全新安裝沒有分頁） */
export function withTab(): Config { const c = defaultConfig(), t = newTab('分頁 1', c.settings); return { ...c, tabs: [t], activeTab: t.id } }
