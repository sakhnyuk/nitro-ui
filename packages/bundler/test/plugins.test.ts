import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { bundle, type BundleMode, type PluginEntry } from '../src/bundle'
import type { BundlePlatform } from '../src/inlinePlatform'

const root = resolve(import.meta.dir, 'fixtures/plugins')

async function bundledCode(entries: PluginEntry[], platform: BundlePlatform, mode: BundleMode, entry = 'app.ts') {
  const result = await bundle(resolve(root, entry), undefined, { platform: platform, mode: mode, appPlugins: { root: root, entries: entries } })
  return result.output.map(output => output.type === 'chunk' ? output.code : '').join('\n')
}

test('an app plugin loads a file type NitroUI does not, with the options from app.json', async () => {
  const code = await bundledCode([['./markdownPlugin.ts', { verbose: true }]], 'ios', 'development')
  expect(code).toContain('ios plugin-message development {\\"verbose\\":true}')
})

test('an app plugin listed without options receives undefined options', async () => {
  const code = await bundledCode(['./markdownPlugin.ts'], 'ios', 'production')
  expect(code).toContain('ios plugin-message production undefined')
})

test('a build that runs once tells app plugins it has no hot updates', async () => {
  const code = await bundledCode(['./markdownPlugin.ts'], 'ios', 'development')
  expect(code).toContain('ios plugin-message development undefined hot=false')
})

test('NitroUI plugins run on the code an app plugin returns', async () => {
  const code = await bundledCode(['./markdownPlugin.ts'], 'android', 'development')
  expect(code).toContain('android plugin-message')
  expect(code).not.toContain('ios plugin-message')
  expect(code).not.toContain('Platform.select')
})

test('app plugins run before NitroUI plugins that handle the same file', async () => {
  const code = await bundledCode(['./svgPlugin.ts'], 'ios', 'development', 'svgApp.ts')
  expect(code).toContain('svg-from-app-plugin')
})

test('a plugin module without a default-exported function fails the build', async () => {
  const build = bundledCode(['./notAFactory.ts'], 'ios', 'development')
  await expect(build).rejects.toThrow('The bundler plugin ./notAFactory.ts must default-export a function that returns Rolldown plugins.')
})

test('packages resolve to their nitro-ui entry before their import entry', async () => {
  const code = await bundledCode(['./markdownPlugin.ts'], 'ios', 'development')
  expect(code).toContain('nitro-ui-entry')
  expect(code).not.toContain('web-entry')
})
