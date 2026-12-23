import path from 'node:path'
import process from 'node:process'
import { defineConfig } from 'vitest/config'
import { DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS } from './utils/devProcessCleanup/shutdown.ts'
import { excludedE2ETestPatterns } from './utils/e2eProjectScope.ts'
import { resolveVitestIncludePatterns } from './utils/vitestTargetFile.ts'

if (!process.env.WEAPP_VITE_E2E_RUNTIME_PROVIDER?.trim()) {
  process.env.WEAPP_VITE_E2E_RUNTIME_PROVIDER = 'headless'
}

const DOM_SETUP_FILE = path.resolve(import.meta.dirname, './vitest.e2e.dom.setup.ts')
const DOM_REPORTER = path.resolve(import.meta.dirname, './scripts/domAcceptanceReport/reporter.ts')

export default defineConfig({
  test: {
    exclude: excludedE2ETestPatterns(),
    include: resolveVitestIncludePatterns(import.meta.dirname, [
      path.resolve(import.meta.dirname, './ide/**/*.test.ts'),
    ]),
    testTimeout: 36_000_000,
    hookTimeout: DEV_PROCESS_CLEANUP_HOOK_TIMEOUT_MS,
    globals: true,
    pool: 'threads',
    maxWorkers: 1,
    fileParallelism: false,
    globalSetup: [path.resolve(import.meta.dirname, 'vitest.e2e.machine.global-setup.ts')],
    setupFiles: [path.resolve(import.meta.dirname, './vitest.e2e.dev-process.setup.ts'), DOM_SETUP_FILE],
    reporters: ['default', DOM_REPORTER],
  },
})
