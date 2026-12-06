import type { NativeChunk } from './utils/nativeFixture'
import { Buffer } from 'node:buffer'
import { readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { APP_PRELUDE_REQUIRE_MARKER, WEAPP_VITE_INJECTED_API_IDENTIFIER } from '@weapp-core/constants'
import { describe, expect, it } from 'vitest'
import { buildFixture, createFixtureRoot, execute } from './utils/nativeFixture'

const VENDOR_PREFIX = 'weapp-vendors/request-globals-'
const SUB_PACKAGE_VENDOR_PREFIX = 'pkg/weapp-vendors/request-globals-'

async function readVendorSourceMap(root: string, vendorCode: string, vendorFileName: string) {
  const match = vendorCode.match(/\/\/[#@]\s*sourceMappingURL=(\S+)/u)
  expect(match).not.toBeNull()
  const mapFileName = path.posix.normalize(path.posix.join(path.posix.dirname(vendorFileName), match![1]))
  const mapDir = path.posix.dirname(mapFileName)
  const source = await readFile(path.join(root, 'dist', mapFileName), 'utf8')
  return {
    mapFileName,
    mapDir,
    map: JSON.parse(source) as { sources: string[] },
  }
}

/** 只按 emitted 文件的 sourceMappingURL 解析源码路径，避免用内存态掩盖发布结果。 */
async function expectSourceMapResolvesTo(root: string, mapDir: string, sources: string[], expectedSource: string) {
  expect(sources.length).toBeGreaterThan(0)
  for (const source of sources) {
    const resolved = path.resolve(root, 'dist', mapDir, source)
    await expect(readFile(resolved, 'utf8')).resolves.toBe(expectedSource)
  }
}

function readInlineSourceMap(code: string) {
  const match = code.match(/\/\/[#@]\s*sourceMappingURL=data:application\/json(?:;charset=[^;,]*)?;base64,([a-z\d+/=]+)/iu)
  expect(match).not.toBeNull()
  return JSON.parse(Buffer.from(match![1], 'base64').toString('utf8')) as { sources: string[] }
}

describe('native sub-package vendor localization', () => {
  it('emits vendor chunks used only by one sub-package inside that sub-package', async () => {
    const root = await createFixtureRoot('weapp-native-subpackage-vendor-')
    const chunks: NativeChunk[] = []
    try {
      const files = await buildFixture(root, false, chunks, {
        appSource: 'App({})',
        normalSubPackage: true,
        pageSource: 'globalThis.__mainVendorProbe = typeof atob',
        subPackagePageSource: 'globalThis.__pkgVendorProbe = typeof fetch',
      })

      const subPackageVendorFiles = [...files.keys()].filter(fileName => fileName.startsWith(SUB_PACKAGE_VENDOR_PREFIX))
      expect(subPackageVendorFiles.length).toBeGreaterThan(0)
      // 主包页面使用的 atob 仍保留在主包 vendor，混合场景不能整批下沉。
      expect([...files.keys()].some(fileName => fileName.startsWith(VENDOR_PREFIX))).toBe(true)
      const rootVendorFilesWithFetch = [...files.entries()]
        .filter(([fileName, code]) => fileName.startsWith(VENDOR_PREFIX) && code.includes('fetch'))
        .map(([fileName]) => fileName)
      expect(rootVendorFilesWithFetch).toEqual([])

      const pkgPageCode = files.get('pkg/pages/index/index.js')
      expect(pkgPageCode).toContain(`require("../../${VENDOR_PREFIX}`)
      expect(pkgPageCode).not.toContain(`require("../../../${VENDOR_PREFIX}`)

      const pkgPageChunk = chunks.find(chunk => chunk.fileName === 'pkg/pages/index/index.js')
      expect(pkgPageChunk?.imports.some(fileName => fileName.startsWith(SUB_PACKAGE_VENDOR_PREFIX))).toBe(true)
      expect(pkgPageChunk?.imports.some(fileName => fileName.startsWith(VENDOR_PREFIX))).toBe(false)

      const executed = execute(files, ['pages/index/index.js', 'pkg/pages/index/index.js'])
      expect((executed.context as any).__mainVendorProbe).toBe('function')
      expect((executed.context as any).__pkgVendorProbe).toBe('function')
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 600_000)

  it('localizes generic packaged runtime vendors consumed by one sub-package', async () => {
    const root = await createFixtureRoot('weapp-native-subpackage-generic-vendor-')
    const chunks: NativeChunk[] = []
    try {
      const files = await buildFixture(root, false, chunks, {
        appSource: 'App({})',
        normalSubPackage: true,
        pageSource: 'Page({})',
        stableVendor: true,
        subPackagePageSource: `import { acmeProbe } from 'acme-runtime'
          globalThis.__pkgAcmeProbe = acmeProbe
          Page({ data: {} })`,
      })

      const rootVendorFiles = [...files.keys()].filter(fileName => fileName.startsWith('weapp-vendors/acme-'))
      expect(rootVendorFiles).toEqual([])
      const subPackageVendorFiles = [...files.keys()].filter(fileName => fileName.startsWith('pkg/weapp-vendors/acme-'))
      expect(subPackageVendorFiles.length).toBe(1)

      const pkgPageCode = files.get('pkg/pages/index/index.js')
      expect(pkgPageCode).toContain('require("../../weapp-vendors/acme-')
      expect(pkgPageCode).not.toContain('require("../../../weapp-vendors/acme-')

      const executed = execute(files, ['pages/index/index.js', 'pkg/pages/index/index.js'])
      expect((executed.context as any).__pkgAcmeProbe).toBe('acme-runtime')
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 600_000)

  it('keeps platform api rewrite when a generic vendor is localized', async () => {
    const root = await createFixtureRoot('weapp-native-subpackage-platform-vendor-')
    const chunks: NativeChunk[] = []
    try {
      const files = await buildFixture(root, false, chunks, {
        appSource: 'App({})',
        normalSubPackage: true,
        pageSource: 'Page({})',
        sourceMap: true,
        injectWeapi: { enabled: true, replaceWx: true },
        subPackagePlatformVendor: true,
        subPackagePageSource: `const { platform } = require('wx-probe')
          globalThis.__pkgPlatform = platform
          Page({ data: {} })`,
      })

      const vendorFileName = [...files.keys()].find(fileName => fileName.startsWith('pkg/weapp-vendors/wx-probe-'))
      expect(vendorFileName).toBeDefined()
      const vendorCode = files.get(vendorFileName!)!
      // 下沉后仍由 generateBundle 完成平台 API 改写，不能把原始 wx 调用落盘。
      expect(vendorCode).not.toContain('wx.getSystemInfoSync')
      expect(vendorCode).toContain(`var ${WEAPP_VITE_INJECTED_API_IDENTIFIER} =`)
      expect(vendorCode).toContain(`${WEAPP_VITE_INJECTED_API_IDENTIFIER}.getSystemInfoSync()`)

      const { mapDir, map } = await readVendorSourceMap(root, vendorCode, vendorFileName!)
      expect(map.sources).toEqual(['../../../node_modules/wx-probe/dist/index-abcdef.js'])
      await expectSourceMapResolvesTo(root, mapDir, map.sources, 'exports.platform = wx.getSystemInfoSync().platform')
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 600_000)

  it('rebases localized vendor source map sources to the sub-package directory', async () => {
    const root = await createFixtureRoot('weapp-native-subpackage-vendor-sourcemap-')
    const chunks: NativeChunk[] = []
    try {
      const files = await buildFixture(root, false, chunks, {
        appSource: 'App({})',
        normalSubPackage: true,
        pageSource: 'Page({})',
        sourceMap: true,
        stableVendor: true,
        subPackagePageSource: `import { acmeProbe } from 'acme-runtime'
          globalThis.__pkgAcmeProbe = acmeProbe
          Page({ data: {} })`,
      })

      const vendorFileName = [...files.keys()].find(fileName => fileName.startsWith('pkg/weapp-vendors/acme-runtime-'))
      expect(vendorFileName).toBeDefined()
      const vendorCode = files.get(vendorFileName!)!

      const { mapFileName, mapDir, map } = await readVendorSourceMap(root, vendorCode, vendorFileName!)
      expect(mapFileName).toBe(`${vendorFileName}.map`)
      // 原目录的 `../../` 在新目录会指向 dist/node_modules，必须整体外移一层。
      expect(map.sources).not.toContain('../../node_modules/acme-runtime/dist/index-abcdef.js')
      expect(map.sources).toEqual(['../../../node_modules/acme-runtime/dist/index-abcdef.js'])
      await expectSourceMapResolvesTo(root, mapDir, map.sources, `export const acmeProbe = 'acme-runtime'`)
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 600_000)

  it('keeps localized inline source maps inline and rebases the data url', async () => {
    const root = await createFixtureRoot('weapp-native-subpackage-vendor-inline-sourcemap-')
    const chunks: NativeChunk[] = []
    try {
      const files = await buildFixture(root, false, chunks, {
        appSource: 'App({})',
        normalSubPackage: true,
        pageSource: 'Page({})',
        sourceMap: 'inline',
        stableVendor: true,
        subPackagePageSource: `import { acmeProbe } from 'acme-runtime'
          globalThis.__pkgAcmeProbe = acmeProbe
          Page({ data: {} })`,
      })

      const vendorFileName = [...files.keys()].find(fileName => fileName.startsWith('pkg/weapp-vendors/acme-runtime-'))
      expect(vendorFileName).toBeDefined()
      const vendorCode = files.get(vendorFileName!)!
      // 内联输出必须保持 data URL，不能额外引用外置 .map。
      expect(vendorCode).toContain('sourceMappingURL=data:application/json')
      expect(vendorCode).not.toMatch(/sourceMappingURL=(?!data:)\S+/u)

      const map = readInlineSourceMap(vendorCode)
      const mapDir = path.posix.dirname(vendorFileName!)
      expect(map.sources).toEqual(['../../../node_modules/acme-runtime/dist/index-abcdef.js'])
      await expectSourceMapResolvesTo(root, mapDir, map.sources, `export const acmeProbe = 'acme-runtime'`)

      const mapFiles = (await readdir(path.join(root, 'dist'), { recursive: true }))
        .map(fileName => fileName.replaceAll('\\', '/'))
        .filter(fileName => fileName.startsWith('pkg/weapp-vendors/') && fileName.endsWith('.map'))
      expect(mapFiles).toEqual([])
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 600_000)

  it('keeps request-global bindings on a localized vendor that reads a free global at init', async () => {
    const root = await createFixtureRoot('weapp-native-subpackage-auto-vendor-')
    const chunks: NativeChunk[] = []
    try {
      const files = await buildFixture(root, false, chunks, {
        appSource: 'App({})',
        autoVendorFetch: true,
        autoWebRuntime: true,
        normalSubPackage: true,
        pageSource: 'Page({})',
        subPackagePageSource: `import { vendorProbe } from 'eventsource-parser'
          globalThis.__pkgAutoVendorProbe = vendorProbe
          Page({ data: {} })`,
      })

      const vendorFileName = [...files.keys()].find(fileName => fileName.startsWith('pkg/weapp-vendors/eventsource-parser-'))
      expect(vendorFileName).toBeDefined()
      const vendorCode = files.get(vendorFileName!)!
      // auto 模式只提前安装 eager 目标，非 eager 全局必须在消费作用域内绑定；
      // 搬迁发生在注入之后，下沉块才能带上自己的运行时与绑定。
      expect(vendorCode).toContain('typeof fetch')
      expect(vendorCode).toContain('var fetch =')
      expect([...files.keys()].some(fileName => fileName.startsWith('weapp-vendors/eventsource-parser-'))).toBe(false)

      // 安装器同样被下沉后，分包 prelude 必须按新路径解析，不能丢掉启动期安装。
      const pkgPrelude = files.get('pkg/app.prelude.js')
      expect(pkgPrelude).toContain('installWebRuntimeGlobals')
      expect(pkgPrelude).toMatch(/require\("\.\/weapp-vendors\/[^"]+"\)/u)
      expect(pkgPrelude).not.toMatch(/require\("\.\.\//u)
      expect(files.get('pkg/pages/index/index.js')).toContain(`/* ${APP_PRELUDE_REQUIRE_MARKER} */require("../../app.prelude.js")`)
      // 主包 prelude 不能反过来引用分包内的安装器。
      expect(files.get('app.prelude.js')?.trim()).toBe('')

      const executed = execute(files, ['pages/index/index.js', 'pkg/pages/index/index.js'])
      expect((executed.context as any).__pkgAutoVendorProbe).toBe('function')
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 600_000)

  it('preserves source map paths that escape the project directory', async () => {
    const base = await createFixtureRoot('weapp-native-subpackage-ancestor-vendor-')
    const root = path.join(base, 'apps/demo')
    const chunks: NativeChunk[] = []
    try {
      const files = await buildFixture(root, false, chunks, {
        ancestorVendor: true,
        appSource: 'App({})',
        normalSubPackage: true,
        pageSource: 'Page({})',
        sourceMap: true,
        subPackagePageSource: `import { ancestorProbe } from 'ancestor-vendor'
          globalThis.__pkgAncestorProbe = ancestorProbe
          Page({ data: {} })`,
      })

      const vendorFileName = [...files.keys()].find(fileName => fileName.startsWith('pkg/weapp-vendors/ancestor-vendor-'))
      expect(vendorFileName).toBeDefined()
      const vendorCode = files.get(vendorFileName!)!

      const { mapDir, map } = await readVendorSourceMap(root, vendorCode, vendorFileName!)
      // 源码位于项目目录之外的祖先 node_modules，固定虚拟根会截断多出来的 `../`。
      expect(map.sources).toEqual(['../../../../../node_modules/ancestor-vendor/dist/index-abcdef.js'])
      await expectSourceMapResolvesTo(root, mapDir, map.sources, `export const ancestorProbe = 'ancestor-vendor'`)
    }
    finally {
      await rm(base, { recursive: true, force: true })
    }
  }, 600_000)
})
