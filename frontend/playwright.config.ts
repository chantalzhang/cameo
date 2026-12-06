import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  use: { baseURL: 'http://127.0.0.1:43817', viewport: { width: 390, height: 844 } },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 43817 --strictPort',
    url: 'http://127.0.0.1:43817/login',
    reuseExistingServer: false,
  },
})
