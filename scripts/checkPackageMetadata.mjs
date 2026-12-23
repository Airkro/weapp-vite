import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES_DIR = path.join(ROOT_DIR, 'packages-runtime')
const ECOSYSTEM_REPO = 'git+https://github.com/weapp-vite/ecosystem.git'
const ECOSYSTEM_ISSUES = 'https://github.com/weapp-vite/ecosystem/issues'
const UPSTREAM_REPOSITORY = 'github.com/weapp-vite/weapp-vite'

const errors = []

function check(condition, message) {
  if (!condition) {
    errors.push(message)
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function checkRepositoryMetadata(manifest, label) {
  check(manifest.repository?.url === ECOSYSTEM_REPO, `${label}: repository.url 应指向 ecosystem 仓库`)
  check(manifest.bugs?.url === ECOSYSTEM_ISSUES, `${label}: bugs.url 应指向 ecosystem issues`)
  if (manifest.homepage) {
    check(!manifest.homepage.includes(UPSTREAM_REPOSITORY), `${label}: homepage 仍指向原仓`)
  }
}

const rootManifest = readJson(path.join(ROOT_DIR, 'package.json'))
checkRepositoryMetadata(rootManifest, 'package.json')

const packageDirs = fs.readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .filter(name => fs.existsSync(path.join(PACKAGES_DIR, name, 'package.json')))

for (const dir of packageDirs) {
  const file = path.join(PACKAGES_DIR, dir, 'package.json')
  const manifest = readJson(file)
  const label = `packages-runtime/${dir}`

  checkRepositoryMetadata(manifest, label)
  check(
    manifest.repository?.directory === `packages-runtime/${dir}`,
    `${label}: repository.directory 应为 packages-runtime/${dir}`,
  )
  check(manifest.publishConfig?.access === 'public', `${label}: publishConfig.access 应为 public`)
  check(
    manifest.publishConfig?.registry === 'https://registry.npmjs.org',
    `${label}: publishConfig.registry 应为 npm 官方源`,
  )

  for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
    if ((name === 'wevu' || name === 'weapp-vite') && range === 'workspace:*') {
      errors.push(`${label}: peerDependencies.${name} 不应使用 workspace:*，发布后会变成精确版本`)
    }
  }
  for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
    if (range === 'workspace:*') {
      errors.push(`${label}: dependencies.${name} 不应使用 workspace:*，避免发布后锁死精确版本`)
    }
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exitCode = 1
}
else {
  console.log(`Checked ${packageDirs.length} ecosystem packages.`)
}
